import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());uid=a['free']['id']
base=f"""BEGIN;
DELETE FROM public.registration_completions WHERE user_id='{uid}';
DELETE FROM public.company_settings WHERE user_id='{uid}';
DELETE FROM public.subscriptions WHERE user_id='{uid}';
INSERT INTO public.invitation_codes(code,max_uses) VALUES('ATOMIC-RELEASE-TEST',1);
"""
call=f"SELECT public.complete_registration('{uid}','Test','ATOMIC-RELEASE-TEST',NULL);"
state=f"""SELECT 'STATE='||(SELECT count(*) FROM public.company_settings WHERE user_id='{uid}')||':'||(SELECT count(*) FROM public.subscriptions WHERE user_id='{uid}')||':'||(SELECT use_count FROM public.invitation_codes WHERE code='ATOMIC-RELEASE-TEST')||':'||(SELECT count(*) FROM public.registration_completions WHERE user_id='{uid}');"""
cases=[('normal and repeated setup',call+call,'STATE=1:1:1:1'),('invalid code',f"SELECT public.complete_registration('{uid}','Test','BAD-CODE',NULL);",'STATE=0:0:0:0'),('partial legacy settings',f"INSERT INTO public.company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency) VALUES('{uid}','Keep me','','','','','','SEK');"+call,'STATE=1:1:1:1'),('injected subscription failure',f"""CREATE FUNCTION public.release_registration_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END; $$;
CREATE TRIGGER release_registration_fail BEFORE INSERT ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.release_registration_fail();
DO $$ BEGIN PERFORM public.complete_registration('{uid}','Test','ATOMIC-RELEASE-TEST',NULL); RAISE EXCEPTION 'expected failure missing'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'injected' THEN RAISE; END IF; END; $$;""",'STATE=0:0:0:0')]
cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'))
owner=a['owner']['id']
invite=f"""DELETE FROM public.company_members WHERE user_id='{uid}';
INSERT INTO public.company_invitations(company_id,invited_by,invited_email,token,expires_at) VALUES('{cid}','{owner}','{a['free']['email']}','release-signup-atomic',now()+interval '1 day');"""
invite_call=f"SELECT public.complete_registration('{uid}','','','release-signup-atomic');"
cases.extend([
 ('company invitation and retry',invite+invite_call+invite_call,'STATE=1:1:0:1'),
 ('wrong invitation email',invite+"UPDATE public.company_invitations SET invited_email='different@amida.example' WHERE token='release-signup-atomic';"+invite_call,'STATE=0:0:0:0'),
])
results=[]
for name,body,expected in cases:
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=base+body+state+'ROLLBACK;',text=True,capture_output=True)
 ok=r.returncode==0 and expected in r.stdout
 print(('PASS ' if ok else 'FAIL ')+name)
 if not ok: print(r.stderr,r.stdout);raise SystemExit(1)
 results.append({'case':name,'passed':True})
(root/'../amida/review/implementation-registration-atomic-20261204.json').write_text(json.dumps({'local_only':True,'rollback':True,'cases':results,'remaining':['Full API and browser signup','Legacy orphan claiming review','Concurrent registrations']},indent=2)+'\n')
