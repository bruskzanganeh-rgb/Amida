"""Read-only inventory and release recovery plan. Does not deploy or restore anything."""
from pathlib import Path
import subprocess,json,hashlib,datetime,html
root=Path(__file__).resolve().parents[1];r=root.parent/'amida/review';b=root.parent/'.amida-release-baseline-20261204'
m=json.loads((b/'manifest.json').read_text())
verified=[]
for name,digest in m['files'].items():
 assert hashlib.sha256((b/'files'/name).read_bytes()).hexdigest()==digest,name
 verified.append(name)
new=[];changed=[]
for p in sorted((root/'supabase/migrations').glob('*.sql')):
 rel=str(p.relative_to(root));old=subprocess.run(['git','show','HEAD:'+rel],cwd=root,capture_output=True)
 if old.returncode:new.append({'file':rel,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()})
 elif old.stdout!=p.read_bytes():changed.append(rel)
plan=[
 ('Före publiceringsbeslut',f'Lås en identifierad releaseversion och dess källhashar. Jämför verklig produktionsschema/migrationshistorik med manifestet; {len(new)} är skillnaden mot Git-baslinjen, inte en verifierad produktionskö. Kontrollera alla beslut och externa tester. Ingen produktionsåtgärd är godkänd nu.'),
 ('Säkerhetskopiering','Ta en aktuell återställningsbar databasbackup inklusive auth, roller och behörigheter, samt separat inventering/versionering av lagrade filer. Databasbackup ensam återskapar inte filinnehåll eller betalningar. Testa återställningen till en isolerad miljö innan publicering.'),
 ('Prova hela införandet','Kör den exakta ordnade migrationslistan med psql mot en isolerad kopia av produktionsstrukturen och godkända testdata. Frys externa utskick/debiteringar i kopian. Prova gammal och ny appversion mot slutligt schema för att avgöra om kodåtergång är säker. Den lokala tomdatabasrepetitionen ersätter inte detta.'),
 ('Om ett fel upptäcks','Stoppa den berörda skrivningen eller externa åtgärden och bevara journaler. Återsänd inte mejl eller betalningsanrop med nya identiteter när utfallet är okänt. Verifiera status hos tjänsten och stäm av journalen först.'),
 ('Välj återgång utifrån verifierad kompatibilitet','Återgå till föregående appversion endast om den har provats mot det nya schemat och behörigheterna. Annars håll berört flöde stängt och använd en granskad korrigerande migration/patch. Sänk inte säkerhetsregler generellt för att få den gamla appen att fungera.'),
 ('Dataåterställning är sista utväg','Återställ till separat miljö först. Identifiera nya sparningar och externa betalningar/mejl efter backupens tidpunkt; de får inte försvinna eller köras igen. Beslut om produktionsåterställning kräver separat uttryckligt godkännande.'),
 ('Kontroll innan återöppning','Kontrollera Free/Pro/Business-ägare/medlem, privata och delade poster, sparning, bilagor, fakturatotaler, utskick och abonnemangsstatus. Dokumentera avvikelse, åtgärd och verifierat resultat innan berört flöde öppnas.')]
x={'date':datetime.datetime.now().astimezone().isoformat(),'baseCommit':m['head'],'baselineFilesHashVerified':verified,'newMigrationsRelativeToGitBaseline':new,'changedExistingMigrations':changed,'productionMigrationInventoryVerified':False,'productionBackupRestoreVerified':False,'oldCodeNewSchemaCompatibilityVerified':False,'plan':[{'step':a,'action':v} for a,v in plan],'noProductionAction':True}
(r/'implementation-release-recovery-plan-20261205.json').write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n')
e=html.escape
body=''.join('<section><h2>'+e(a)+'</h2><p>'+e(v)+'</p></section>' for a,v in plan)
(r/'release-aterstallningsplan-20261205.html').write_text('<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Amida – återställningsplan</title><style>body{background:#f6f5f1;color:#193039;font:16px/1.6 system-ui;margin:0}main{max-width:850px;margin:auto;padding:24px}section{background:white;border:1px solid #dfe4df;border-radius:12px;padding:18px;margin:16px 0}h2{font-size:20px}a{color:inherit}</style><main><h1>Återställningsplan före publicering</h1><p><strong>Förberedd plan – produktionsåterställning är ännu inte verifierad.</strong></p><p>'+str(len(verified))+' ursprungliga ändrade filer har åter kontrollerats mot säkerhetskopians hashvärden. '+str(len(new))+' nya migrationsfiler finns jämfört med Git-baslinjen. Antal ändrade befintliga migrationsfiler är '+str(len(changed))+'.</p>'+body+'<p><a href="inforande-checklista.html">Gemensam checklista</a></p></main></html>')
print('Verified baseline files:',len(verified),'New migrations:',len(new),'Changed old migrations:',len(changed))
