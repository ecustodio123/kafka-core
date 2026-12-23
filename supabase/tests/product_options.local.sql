-- Isolated catalog test fixture only. Mirrors the existing Commerce tables.
create table public.store_features(store_id bigint primary key, variants_enabled boolean not null default false);
insert into public.store_features values(1,true);
create table public.product_images(
  id bigint generated always as identity primary key, store_id bigint not null, product_id bigint not null,
  image_path text not null, position int not null default 0, color text,
  unique(store_id,product_id,image_path),
  foreign key(store_id,product_id) references public.products(store_id,id) on delete cascade);
create table public.product_variants(
  id bigint generated always as identity primary key, store_id bigint not null, product_id bigint not null,
  size text,color text,color_hex text,available boolean not null default true,
  check(size is not null or color is not null),
  foreign key(store_id,product_id) references public.products(store_id,id) on delete cascade);
create unique index product_variants_combination on public.product_variants(store_id,product_id,lower(size),lower(color)) nulls not distinct;
grant select,update(variants_enabled) on public.store_features to authenticated;
grant select,insert,update,delete on public.product_images,public.product_variants to authenticated;
alter table public.store_features enable row level security;
alter table public.product_images enable row level security;
alter table public.product_variants enable row level security;
create policy features_read on public.store_features for select to authenticated using(true);
create policy gallery_owner on public.product_images for all to authenticated using(
 exists(select 1 from public.stores s where s.id=store_id and s.owner_user_id=auth.uid()));
create policy variants_owner on public.product_variants for all to authenticated using(
 exists(select 1 from public.stores s where s.id=store_id and s.owner_user_id=auth.uid())
 and exists(select 1 from public.store_features f where f.store_id=product_variants.store_id and f.variants_enabled));
