-- Manual integration after Commerce creates product_images and product_variants.
-- No table, RLS, bucket or feature changes. Requires catalog_media from Core Admin.
begin;

-- A gallery reference must take exactly the same retirement lock as a cover.
create trigger catalog_gallery_reference before insert or update of image_path on public.product_images
for each row execute function catalog_media.guard_reference('image_path');

create function catalog_media.queue_gallery_photo() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' or old.image_path is distinct from new.image_path then
    perform catalog_media.enqueue(old.store_id,'product',old.product_id::text,old.image_path);
  end if;
  return null;
end $$;
revoke all on function catalog_media.queue_gallery_photo() from public,anon,authenticated;
create trigger catalog_gallery_previous after delete or update of image_path on public.product_images
for each row execute function catalog_media.queue_gallery_photo();

create or replace function public.claim_catalog_image_cleanup(p_actor uuid,p_store bigint,p_job uuid,p_origin text)
returns jsonb language plpgsql security definer set search_path='' set row_security=off as $$
declare j catalog_media.jobs; shared boolean;
begin
  perform catalog_media.authorize(p_actor,p_store);
  if p_origin is null or not exists(select 1 from catalog_media.settings where singleton and storage_base_url=p_origin) then
    raise exception using errcode='22023',message='Catalog Storage origin is not configured for this backend'; end if;
  perform pg_advisory_xact_lock(721304,1);
  select * into j from catalog_media.jobs where id=p_job and store_id=p_store for update;
  if not found then raise exception using errcode='42501',message='Catalog access denied'; end if;
  if j.state='deleted' then return jsonb_build_object('acquired',false,'state','deleted'); end if;
  if j.state='deleting' and j.claimed_at>clock_timestamp()-interval '2 minutes' then
    return jsonb_build_object('acquired',false,'state','deleting'); end if;
  -- The repository defines Commerce as the exact direct products projection in
  -- 202610100001. Only that reviewed view proves relative paths use product-images
  -- and reference publication is covered by the products media lock/retirement guard.
  -- An independent table/materialized/changed view may have other writers/buckets:
  -- retain ALL candidates, even if currently empty, rather than race those writers.
  -- pg_get_viewdef rendering differences also fail closed; review, never auto-approve.
  -- Production signature independently confirmed by the operator: same direct
  -- products.image_path projection; only pricing/offer expressions are derived.
  if not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='kafka_commerce_products'
      and case when c.relkind='v' then md5(pg_get_viewdef(c.oid,true)) in (
        'b90b085818ea02f9dfe71143dd81492b',
        -- Commerce with slug, long_description and gallery/variant existence flags.
        'e334dc9d183e408305c02b31fe2647d5',
        '2a6cd6a7bcdf87c59984816f26c429a8')
        else false end) then
    update catalog_media.jobs set state='retained_shared',claimed_at=clock_timestamp() where id=j.id;
    return jsonb_build_object('acquired',false,'state','retained_shared');
  end if;
  select exists(select 1 from (
    select image_path as value,true as relative from public.products union all select image_url,false from public.categories
    union all select image_url,false from public.services union all select image_url,false from public.staff
    union all select image_path,true from public.product_images
    union all select image_path,true from public.kafka_commerce_products
  ) refs where value is not null and (catalog_media.reference_key(value,relative) is null or
    catalog_media.reference_key(value,relative)=j.bucket || '/' || j.path)) into shared;
  if shared then
    update catalog_media.jobs set state='retained_shared',claimed_at=clock_timestamp() where id=j.id;
    return jsonb_build_object('acquired',false,'state','retained_shared');
  end if;
  update catalog_media.jobs set state='deleting',retired_at=coalesce(retired_at,clock_timestamp()),
    claimed_at=clock_timestamp(),claim_token=gen_random_uuid() where id=j.id returning * into j;
  return jsonb_build_object('acquired',true,'state','deleting','bucket',j.bucket,'path',j.path,'claim_token',j.claim_token);
end $$;

-- One compare-and-swap for cover, gallery and optional variants. RLS stays active.
create function public.save_product_options(p_store bigint,p_product bigint,p_expected jsonb,
  p_photos jsonb,p_variants jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare
  current_cover text;
  current_images jsonb;
  current_variants jsonb;
  item record;
begin
  select image_path into strict current_cover from public.products
    where store_id=p_store and id=p_product for update;
  if jsonb_typeof(p_photos) is distinct from 'array' or jsonb_array_length(p_photos)>5
    or exists(select 1 from jsonb_array_elements(p_photos) x group by x->>'image_path'
      having count(*)>1 or nullif(btrim(x->>'image_path'),'') is null) then
    raise exception 'Invalid photos';
  end if;
  perform 1 from public.product_images where store_id=p_store and product_id=p_product for update;
  select coalesce(jsonb_agg(to_jsonb(i)-'store_id'-'product_id' order by i.position,i.id),'[]')
    into current_images from public.product_images i where store_id=p_store and product_id=p_product;
  if current_cover is distinct from (p_expected->>'cover') or current_images is distinct from (p_expected->'images') then
    raise exception using errcode='PT409', message='Gallery changed';
  end if;

  if p_variants is not null and p_variants <> 'null'::jsonb then
    if not exists(select 1 from public.store_features where store_id=p_store and variants_enabled)
      or jsonb_typeof(p_variants)<>'array' or jsonb_array_length(p_variants)>30 then
      raise exception 'Variants unavailable';
    end if;
    if exists(select 1 from jsonb_array_elements(p_variants) a where a->>'id' is not null
      group by (a->>'id')::bigint having count(*)>1) then
      raise exception 'Repeated variant ID';
    end if;
    perform 1 from public.product_variants where store_id=p_store and product_id=p_product for update;
    select coalesce(jsonb_agg(to_jsonb(v)-'store_id'-'product_id' order by v.id),'[]')
      into current_variants from public.product_variants v where store_id=p_store and product_id=p_product;
    if current_variants is distinct from (p_expected->'variants') then
      raise exception using errcode='PT409', message='Variants changed';
    end if;
    delete from public.product_variants v where v.store_id=p_store and v.product_id=p_product
      and not exists(select 1 from jsonb_array_elements(p_variants) a where (a->>'id')::bigint=v.id);
    for item in select * from jsonb_to_recordset(p_variants)
      as x(id bigint,size text,color text,color_hex text,available boolean)
    loop
      if item.id is null then
        insert into public.product_variants(store_id,product_id,size,color,color_hex,available)
          values(p_store,p_product,item.size,item.color,item.color_hex,item.available);
      else
        if not exists(select 1 from public.product_variants where store_id=p_store and product_id=p_product and id=item.id) then
          raise exception 'Invalid variant';
        end if;
        update public.product_variants v set size=item.size,color=item.color,color_hex=item.color_hex,available=item.available
          where store_id=p_store and product_id=p_product and v.id=item.id
          and (v.size,v.color,v.color_hex,v.available) is distinct from (item.size,item.color,item.color_hex,item.available);
      end if;
    end loop;
    if not exists(select 1 from public.store_features where store_id=p_store and variants_enabled)
      or (select count(*) from public.product_variants where store_id=p_store and product_id=p_product) <> jsonb_array_length(p_variants) then
      raise exception 'Variants unavailable';
    end if;
  end if;

  delete from public.product_images i where store_id=p_store and product_id=p_product
    and not exists(select 1 from jsonb_array_elements(p_photos) with ordinality a(photo,n)
      where n>1 and photo->>'image_path'=i.image_path);
  update public.products set image_path=p_photos->0->>'image_path'
    where store_id=p_store and id=p_product and image_path is distinct from (p_photos->0->>'image_path');
  insert into public.product_images as i(store_id,product_id,image_path,position,color)
    select p_store,p_product,photo->>'image_path',n-2,photo->>'color'
    from jsonb_array_elements(p_photos) with ordinality a(photo,n) where n>1
    on conflict(store_id,product_id,image_path) do update set position=excluded.position,color=excluded.color
      where (i.position,i.color) is distinct from (excluded.position,excluded.color);
  return true;
end $$;
revoke all on function public.save_product_options(bigint,bigint,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.save_product_options(bigint,bigint,jsonb,jsonb,jsonb) to authenticated;
commit;
