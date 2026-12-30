import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns/promises';
import { pathToFileURL } from 'node:url';

const deny = new net.BlockList();
for (const [address,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) deny.addSubnet(address,bits,'ipv4');
export const isPublicIPv4 = address => net.isIP(address)===4 && !deny.check(address,'ipv4');
export async function publicAddress(host, lookup = dns.lookup) {
  if(typeof host!=='string'||host.length>253||!host||host.endsWith('.local')||!/^([a-zA-Z0-9.-]+)$/.test(host))throw Error('Blocked address');
  if(net.isIP(host)){if(!isPublicIPv4(host))throw Error('Blocked address'); return host;}
  const rows=await lookup(host,{all:true,family:4});
  if(!rows.length||rows.some(row=>!isPublicIPv4(row.address)))throw Error('Blocked address');
  return rows[0].address; // Pin the verified DNS result; never resolve again when connecting.
}
function destination(value,connect=false){
  const u=new URL(connect?'https://'+value:value);
  if(u.username||u.password||!['http:','https:'].includes(u.protocol)||u.hash)throw Error('Blocked destination');
  if(connect&&(u.pathname!=='/'||u.search||u.protocol!=='https:'))throw Error('Blocked tunnel');
  if(!connect&&u.protocol!=='http:')throw Error('HTTP proxy only');
  const port=Number(u.port||(u.protocol==='https:'?443:80));
  if(port!==(connect?443:80))throw Error('Blocked port');
  return {u,port};
}
export function createEgressProxy(lookup=dns.lookup) {
  let tunnels=0;const maxTunnels=128;
  const server=http.createServer({maxHeaderSize:16*1024,requestTimeout:30_000,headersTimeout:10_000},async(req,res)=>{
    try{
      const {u,port}=destination(req.url),address=await publicAddress(u.hostname,lookup);
      const headers={...req.headers,host:u.host};for(const key of ['proxy-authorization','proxy-connection','connection','upgrade','te','trailer','transfer-encoding'])delete headers[key];
      const out=http.request({hostname:address,port,path:u.pathname+u.search,method:req.method,headers,timeout:30_000},up=>{res.writeHead(up.statusCode||502,up.headers);up.pipe(res);});
      out.on('timeout',()=>out.destroy());out.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.on('aborted',()=>out.destroy());req.pipe(out);
    }catch{res.writeHead(403,{'content-type':'text/plain'});res.end('Destination blocked by Harbor browser network policy.');}
  });
  server.on('connect',async(req,client,head)=>{
    if(tunnels>=maxTunnels){client.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');return;}
    tunnels++;let upstream;let released=false;
    const release=()=>{if(!released){released=true;tunnels--;}upstream?.destroy();client.destroy();};
    client.on('error',release);client.on('close',release);client.setTimeout(90_000,release);
    try{
      const {u,port}=destination(req.url,true),address=await publicAddress(u.hostname,lookup);
      if(client.destroyed)return release();
      upstream=net.connect({host:address,port});upstream.setTimeout(90_000,release);upstream.on('error',release);upstream.on('close',release);
      upstream.once('connect',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client);});
    }catch{client.end('HTTP/1.1 403 Forbidden\r\n\r\n');}
  });
  server.maxConnections=256;
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 createEgressProxy().listen(8088,'0.0.0.0');
 // The browser has only an internal network. The fixed TCP relay exposes
 // its authenticated HTTP endpoint through egress's loopback-published port.
 const relay=net.createServer(client=>{
   const dest=net.connect({host:'browser',port:8090});
   const close=()=>{client.destroy();dest.destroy();};
   client.setTimeout(45000,close);dest.setTimeout(45000,close);
   client.on('error',close);dest.on('error',close);client.on('close',close);dest.on('close',close);
   client.pipe(dest);dest.pipe(client);
 });relay.maxConnections=32;relay.listen(8089,'0.0.0.0');
}
