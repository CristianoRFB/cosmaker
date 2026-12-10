/** Dogstar's exclusive address routes to the shared Cosmaker tenant, without a second backend. */
const dogstarEntry = {
  async fetch(request,env) {
    if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
    if (env.DOGSTAR_RELEASE_ENABLED !== 'true' || env.COSMAKER_ORIGIN !== 'https://cosmaker.crisf-bueno10.workers.dev') {
      return new Response('Dogstar Cap: publicação em preparação. O recebimento de solicitações está fechado.',{
        status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Retry-After':'3600'},
      });
    }
    const current=new URL(request.url);
    const publicPaths=new Set(['/','/orcamento','/orcamento/sucesso']);
    let path;
    if (publicPaths.has(current.pathname)) path='/dogstar-cap'+(current.pathname==='/' ? '' : current.pathname);
    else if (current.pathname==='/equipe') path='/atelier/dogstar';
    else if (current.pathname==='/dogstar-cap' || current.pathname.startsWith('/dogstar-cap/')) path=current.pathname;
    else return new Response('Not found',{status:404});
    const target=new URL(path,env.COSMAKER_ORIGIN);
    target.search=current.search;
    return new Response(null,{status:302,headers:{Location:target.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
  },
};
export default dogstarEntry;
