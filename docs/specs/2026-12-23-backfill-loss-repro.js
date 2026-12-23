const http=require('http');const {Worker,Queue}=require('bullmq');const conn=require('./lib/redis');const m=require('./models');const jobs=require('./jobs');const {enqueue}=require('./lib/queue');const queues=require('./queues');
const say=(...a)=>process.stdout.write('REPRO '+a.join(' ')+'\n');const sleep=t=>new Promise(r=>setTimeout(r,t));
let mode='ok',served=0;const h=n=>'0x'+n.toString(16).padStart(64,'0');
const srv=http.createServer((q,s)=>{let d='';q.on('data',c=>d+=c);q.on('end',()=>{const b=JSON.parse(d);const ok=r=>{s.setHeader('content-type','application/json');s.end(JSON.stringify({jsonrpc:'2.0',id:b.id,result:r}))};
if(b.method=='eth_chainId')return ok('0x1');if(b.method=='net_version')return ok('1');
if(b.method=='eth_getBlockByNumber'){if(mode=='429'||(mode=='ok'&&served>=60&&(mode='429'))){s.statusCode=429;return s.end('slow down')}served++;const n=parseInt(b.params[0])||0;return ok({number:'0x'+n.toString(16),hash:h(n+1),parentHash:h(n),nonce:'0x0000000000000000',difficulty:'0x0',gasLimit:'0x1',gasUsed:'0x0',miner:'0x'+'0'.repeat(40),extraData:'0x',timestamp:'0x'+(1700000000+n).toString(16),transactions:[]})}ok(null)})});
(async()=>{await new Promise(r=>srv.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+srv.address().port;
const u=await m.User.create({firebaseUserId:'u1',email:'a@b.c',apiKey:'x',plan:'free',stripeCustomerId:'c',passwordHash:'x',passwordSalt:'x'},{hooks:false});
const w=await m.Workspace.create({userId:u.id,name:'w',public:true,networkId:'1',rpcServer:url,chain:'ethereum',tracing:'disabled',rpcHealthCheckEnabled:true,rateLimitInterval:null,rateLimitMaxInInterval:null,integrityCheckStartBlockNumber:5000},{hooks:false});
const e=await m.Explorer.create({userId:u.id,workspaceId:w.id,chainId:1,name:'w',slug:'w',rpcServer:url,themes:{},shouldSync:true,syncFailedAttempts:0},{hooks:false});
const p=await m.StripePlan.create({slug:'self-hosted-t',name:'t',capabilities:{skipBilling:true,txLimit:0},price:0,public:false});
await m.StripeSubscription.create({explorerId:e.id,stripePlanId:p.id,status:'active',cycleEndsAt:new Date(0)},{hooks:false});await m.Explorer.update({shouldSync:true},{where:{id:e.id}});
const res={};for(const n of ['batchBlockSync','blockSync','syncRecoveryCheck']){const k=new Worker(n,j=>jobs[n](j),{connection:conn,concurrency:10});k.on('completed',(j,r)=>{if(n=='blockSync'){const x=typeof r=='string'?r:'other';res[x]=(res[x]||0)+1}})}
const st=async l=>{await e.reload();const c=await queues.blockSync.getJobCounts('wait','prioritized','delayed','active','failed');say(l,'stored='+await m.Block.count({where:{workspaceId:w.id}}),'shouldSync='+e.shouldSync,'reason='+e.syncDisabledReason,'queue='+JSON.stringify(c),'outcomes='+JSON.stringify(res))};
await enqueue('batchBlockSync','b',{userId:'u1',workspace:'w',workspaceId:w.id,from:1,to:1000});
for(let i=0;i<30;i++){await sleep(1000);await e.reload();if(!e.shouldSync)break}await sleep(15000);await st('AFTER_OUTAGE');
mode='up';await m.Explorer.update({nextRecoveryCheckAt:new Date(0)},{where:{id:e.id}});await enqueue('syncRecoveryCheck','r',{});await sleep(45000);await st('RPC_BACK_45s');process.exit(0)})().catch(x=>{say('ERR',x.message,(x.errors||[]).map(y=>y.message).join());process.exit(1)});
