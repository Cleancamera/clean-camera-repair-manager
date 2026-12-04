export default async function(){const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key}=process.env;return Response.json({url,key},{status:url&&key?200:503});}
