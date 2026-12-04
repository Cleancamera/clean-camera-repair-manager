const url=process.env.SUPABASE_URL;
export const config={schedule:'*/5 * * * *'};
export default async function(){
 if(process.env.ENABLE_EMAIL!=='true')return new Response('Email disabled');
 const {SUPABASE_SERVICE_ROLE_KEY:key,RESEND_API_KEY,EMAIL_FROM,APP_URL}=process.env;
 if(!key||!RESEND_API_KEY||!EMAIL_FROM)throw Error('Decision notification configuration missing');
 const headers={apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'};
 const base=url+'/rest/v1/cc_decision_outbox';
 const q=await fetch(base+'?sent_at=is.null&order=created_at.asc&limit=20',{headers});if(!q.ok)throw Error('Outbox read failed');
 for(const row of await q.json()){
 const sent=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'cc-decision-'+row.id},body:JSON.stringify({from:EMAIL_FROM,to:[row.recipient],reply_to:'tim@cleancamera.com',subject:row.subject,text:row.body+'\n\n'+(APP_URL||'')})});
 if(!sent.ok){console.error('Decision email failed',row.id,sent.status);continue;}
 const mark=await fetch(base+'?id=eq.'+row.id+'&sent_at=is.null',{method:'PATCH',headers,body:JSON.stringify({sent_at:new Date().toISOString()})});if(!mark.ok)throw Error('Email accepted but outbox update failed');
 }
 return new Response('OK');
}
