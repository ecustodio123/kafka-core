// Loopback-only preview. All records and WebP uploads live in this process.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const origin = 'http://127.0.0.1:5198'
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const stores = ['Moda · Con tallas y colores','Catálogo clásico','Sin configuración'].map((name,i) =>
  ({ id:i+1, name, slug:'demo-'+(i+1), owner_user_id:owner }))
const flags = stores.slice(0,2).map(({id}) => ({ store_id:id, commerce_enabled:true, variants_enabled:id===1,
  staff_enabled:false, services_enabled:false, publications_enabled:false }))
const base = { name:'Polo clásico', price:49, description:'Polo de algodón', long_description:null,
  available:true, active:true, visual_rating:5, category_id:null, discount_price:null, discount_active:false,
  created_at:new Date().toISOString(), image_path:null }
const products = stores.map(({id}) => ({ ...base, id, store_id:id }))
const files = new Map()
for (const [index, color] of ['#263950','#c47550','#647e6c'].entries()) {
  files.set(`1/1/${index}.webp`,new Blob([`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
    <rect width="180" height="180" fill="#f4f2ee"/><path d="M26 150 Q88 134 155 148 Q90 161 26 150" fill="#dedbd7"/>
    <path d="M70 28 L43 36 15 70 40 88 54 73 51 145 Q90 150 129 145 L126 73 140 88 165 70 137 36 110 28 Q90 53 70 28" fill="${color}"/>
    <path d="M68 29 Q90 60 112 29 M56 139 Q90 144 124 139 M21 66 L44 82 M159 66 L136 82" stroke="#ffffff55" fill="none" stroke-width="2"/>
    </svg>`],{type:'image/svg+xml'}))
}
products[0].image_path='1/1/0.webp'
let images = [1,2].map(id => ({ id, store_id:1, product_id:1, image_path:`1/1/${id}.webp`, position:id-1, color:id===1?'Terracota':null }))
let variants = ['S','M','L'].flatMap((size,i) => ['Azul','Terracota'].map((color,j) => ({
  id:i*2+j+1,store_id:1,product_id:1,size,color,color_hex:j?'#c47550':'#263950',available:i+j!==3,
})))
let seq=100
const operations = new Map()
const demo = {
  name:'products-local-only',
  transformIndexHtml(html) {
    return html.replace('<body>',`<body><div class="bg-slate-950 p-2 text-center text-xs text-white">
      Demo local · Datos ficticios · <a class="underline" href="/">Admin</a> · <a class="underline" href="/?super">Super Admin</a></div>
      <script>
        const user = { id:'${owner}', email:'demo@example.test', app_metadata:{global_role:location.search==='?super'?'super_admin':'admin'}, aud:'authenticated' }
        const exp = Math.floor(Date.now()/1000)+3600
        const encode = o => btoa(JSON.stringify(o)).replaceAll('=','').replaceAll('+','-').replaceAll('/','_')
        localStorage.setItem('sb-127-auth-token',JSON.stringify({user,expires_at:exp,token_type:'bearer',refresh_token:'local',
          access_token:encode({alg:'none'})+'.'+encode({sub:user.id,exp,role:user.app_metadata.global_role})+'.local'}))
      </script>`)
  },
  configureServer(server) {
    server.middlewares.use(async (req,res,next) => {
      const url=new URL(req.url,origin)
      if (!/^\/(auth|storage|functions|rest)\/v1\//.test(url.pathname)) return next()
      const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
      try {
        const token=req.headers.authorization?.split('.')[1]
        const role=token && JSON.parse(Buffer.from(token,'base64url')).role
        if (url.pathname==='/auth/v1/user') return send({id:owner,email:'demo@example.test',app_metadata:{global_role:role},aud:'authenticated'})
        if (url.pathname.startsWith('/storage/')) {
          const key=url.pathname.split('/product-images/')[1]
          if(req.method==='POST'){
            const data=await new Response(req,{headers:{'content-type':req.headers['content-type']}}).formData()
            const blob=[...data.values()].find(v=>v instanceof Blob)
            if(!blob || blob.type!=='image/webp' || files.has(key)) return send({},409)
            files.set(key,blob);return send({Key:key})
          }
          const blob=files.get(key)
          if(!blob) return send({code:'NoSuchKey'},404)
          res.writeHead(200,{'Content-Type':blob.type});return res.end(Buffer.from(await blob.arrayBuffer()))
        }
        let raw=''
        for await(const chunk of req) raw+=chunk
        const body=JSON.parse(raw||'{}')
        const table=url.pathname.split('/').pop()
        const field=k=>Number(url.searchParams.get(k)?.slice(3))
        const store=field('store_id')||body.store_id||body.p_store||body.p_store_id
        const id=field('id')||field('product_id')||body.p_product
        const item=products.find(p=>p.id===id && p.store_id===store)
        const match=r=>r.store_id===store && r.product_id===id
        if(table==='stores') return send(stores)
        if(table==='store_features'){
          const flag=flags.find(f=>f.store_id===store)
          if(req.method==='GET') return send(flag?[flag]:[])
          if(role!=='super_admin') return send({},403)
          if(!flag){flags.push(body);return send(body)}
          Object.assign(flag,body);return send([flag])
        }
        if(table==='categories') return send([])
        if(table==='products'){
          if(req.method==='PATCH') Object.assign(item,body)
          if(req.headers.accept?.includes('vnd.pgrst.object')) return send(item)
          const rows=products.filter(p=>p.store_id===store && (!id||p.id===id))
          if(url.searchParams.get('select')?.includes('product_variants(')) {
            return send(rows.map(p=>({...p,product_variants:variants.filter(v=>v.store_id===store && v.product_id===p.id)})))
          }
          return send(rows)
        }
        if(table==='product_images') return send(images.filter(match).map(({id,position,color,image_path})=>({id,position,color,image_path})))
        if(table==='product_variants') return send(variants.filter(match).map(({id,size,color,color_hex,available})=>({id,size,color,color_hex,available})))
        if(table==='create_product_idempotent'){
          let product=operations.get(body.p_operation_id)
          if(!product && body.p_input){
            product={...base,...body.p_input,store_id:store,id:seq++}
            products.unshift(product);operations.set(body.p_operation_id,product)
          }
          return send({status:product?'found':'not_found',product:product??null})
        }
        if(table==='save_product_options' && item){
          if(body.p_variants && !flags.find(f=>f.store_id===store)?.variants_enabled) return send({},403)
          item.image_path=body.p_photos[0]?.image_path??null
          const link=row=>({id:seq++,store_id:store,product_id:id,...row})
          images=images.filter(r=>!match(r)).concat(body.p_photos.slice(1).map((p,position)=>link({...p,position})))
          if(body.p_variants) variants=variants.filter(r=>!match(r)).concat(body.p_variants.map(link))
          return send(true)
        }
        if(table==='catalog-delete' && body.action==='cleanup')return send({deleted:false,cleanup:'complete'})
        return send({},404)
      }catch{return send({},400)}
    })
  },
}
const server=await createServer({configFile:false,envDir:false,cacheDir:'node_modules/.vite-options-demo',
  plugins:[demo,react(),tailwindcss()],define:{'import.meta.env.VITE_SUPABASE_URL':JSON.stringify(origin),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY':JSON.stringify('local-demo')},
  server:{host:'127.0.0.1',port:5198,strictPort:true}})
await server.listen()
server.printUrls()
