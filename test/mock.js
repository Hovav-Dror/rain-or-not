// Mock Open-Meteo responses for offline testing.
function rng(seed){let s=seed%2147483647;if(s<=0)s+=2147483646;return()=>(s=s*16807%2147483647)/2147483647;}
function U(str){const x=Math.sin(hash(str)*0.0001+hash(str+'x'))*43758.5453;return x-Math.floor(x);}
function hash(str){let h=7;for(const c of str)h=(h*31+c.charCodeAt(0))>>>0;return h;}
function hoursFor(start,end){const out=[];let t=Date.parse(start+'T00:00Z');const e=Date.parse(end+'T23:00Z');for(;t<=e;t+=36e5)out.push(new Date(t).toISOString().slice(0,13)+':00');return out;}
// "true" weather: rainy spells on certain days
function truthAt(time){const r=U(time.slice(0,10));const day=r<0.25;if(!day)return 0;const h=+time.slice(11,13);const r2=U(time);return r2<0.45?+(r2*4*(r<0.1?3:1)).toFixed(1):0;}
function modelAt(model,time,lead){const t=truthAt(time);const day=time.slice(0,10);const h=+time.slice(11,13);
  const skill={ecmwf_ifs025:0.06,icon_seamless:0.09,gfs_seamless:0.13,gem_seamless:0.11,meteofrance_seamless:0.1}[model]||0.12;
  const rd=U(model+day+lead);const flip=rd<skill*(1+lead*0.5);
  const dayWet=U(day)<0.25;
  const bias={gfs_seamless:1.3,icon_seamless:0.8,gem_seamless:1.1}[model]||1;
  if(flip&&dayWet)return 0;
  if(flip&&!dayWet)return (h>=10&&h<16)?+(rd*8).toFixed(1):0;
  return +(t*bias*(0.7+U(model+time+lead)*0.6)).toFixed(1);}
function addDays(s,n){return new Date(Date.parse(s+'T00:00Z')+n*864e5).toISOString().slice(0,10);}
function today(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem'}).format(new Date());}
function respond(url){
  const u=new URL(url);const p=u.searchParams;const host=u.hostname;
  if(host.startsWith('geocoding'))return {results:[{name:'כפר מוצ"ש מבחן',admin1:'מחוז המרכז',latitude:32.1,longitude:34.9}]};
  if(host.startsWith('api.')){const start=today(),end=addDays(start,15);const time=hoursFor(start,end);const m=p.get('models');
    if(!m)return {hourly:{time,temperature_2m:time.map((t,i)=>15+5*Math.sin(i/24*6.28)),precipitation_probability:time.map(t=>truthAt(t)>0?70:10),wind_gusts_10m:time.map(()=>30)}};
    const cut=m==='meteofrance_seamless'?4*24:m==='ukmo_seamless'?7*24:999;
    return {hourly:{time,precipitation:time.map((t,i)=>i>cut?null:modelAt(m,t,Math.floor(i/24)))}};}
  if(host.startsWith('ensemble')){const start=today(),end=addDays(start,15);const time=hoursFor(start,end);const m=p.get('models');const H={time,precipitation:time.map(t=>modelAt(m,t,1))};
    for(let k=1;k<=30;k++)H['precipitation_member'+String(k).padStart(2,'0')]=time.map(t=>modelAt(m+k,t,2));return {hourly:H};}
  if(host.startsWith('previous')){const m=p.get('models');if(m==='jma_seamless')return {__status:400,error:true,reason:'Invalid model'};
    const time=hoursFor(p.get('start_date'),p.get('end_date'));const H={time};
    for(const v of p.get('hourly').split(',')){const L=v==='precipitation'?0:+v.replace('precipitation_previous_day','');
      // use suffixed keys to test robustness
      H[v+'_'+m]=time.map(t=>(m==='meteofrance_seamless'&&L>4)?null:modelAt(m,t,L));}
    return {hourly:H};}
  if(host.startsWith('archive')){const time=hoursFor(p.get('start_date'),p.get('end_date'));const lim=addDays(today(),-5);return {hourly:{time,precipitation:time.map(t=>t.slice(0,10)>lim?null:truthAt(t))}};}
  return {__status:404,error:true,reason:'unknown'};
}
module.exports={respond};
