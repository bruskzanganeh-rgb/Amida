"""Exercise the local HTTP routes without Apple secrets or payment side effects."""
import urllib.request, urllib.error, json, subprocess, base64
url='http://127.0.0.1:3102'
def snapshot():
 result=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',"SELECT md5(coalesce(jsonb_agg(to_jsonb(s) ORDER BY user_id)::text,'')) FROM public.subscriptions s"],capture_output=True,text=True,check=True)
 return result.stdout.strip()
def post(path,body):
 request=urllib.request.Request(url+path,data=json.dumps(body).encode(),headers={'Content-Type':'application/json'},method='POST')
 try:
  with urllib.request.urlopen(request,timeout=60) as response:return response.status,json.load(response)
 except urllib.error.HTTPError as error:return error.code,json.load(error)
before=snapshot()
status,_=post('/api/iap/validate',{'transactionId':'123','productId':'amida_team_yearly'})
assert status==401,('unauthenticated validation',status)
status,_=post('/api/iap/webhook',{})
assert status==400,('missing payload',status)
encoded=base64.urlsafe_b64encode(json.dumps({'notificationType':'SUBSCRIBED','data':{'signedTransactionInfo':'forged'}}).encode()).decode().rstrip('=')
status,result=post('/api/iap/webhook',{'signedPayload':'eyJhbGciOiJub25lIn0.'+encoded+'.forged'})
assert status>=400 and result.get('received') is not True,('forged payload',status)
assert before==snapshot(),'Subscription data changed'
print('PASS: local HTTP rejects unauthenticated purchase, missing payload and forged notification; all subscriptions unchanged')
