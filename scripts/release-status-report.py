"""Render a bounded prerelease status report from the shared checklist."""
import json,html
from datetime import date
from pathlib import Path
r=Path(__file__).resolve().parents[2]/'amida/review'
c=json.loads((r/'inforande-checklista.json').read_text())
rows=[t for s in c['stages'] for t in s['tasks'] if t['id']!='E4']
done=sum(t['status']=='done' for t in rows)
def swedish_count(number):
    return f'{number:,}'.replace(',', ' ')

def evidence(name):
    return json.loads((r / f'implementation-{name}-20261205.json').read_text())

build = evidence('consolidated-release-build')
api = evidence('release-report-review')
if api['localApiTestsPassed'] != api['localApiTestsTotal']:
    raise ValueError('Local integration tests need review')
schema = evidence('production-structure-rehearsal')
data = evidence('production-data-rehearsal')
source = json.loads((r.parent.parent / '.amida-release-checkpoints/current-restore-verification.json').read_text())
if source['restoredBuildExit'] or source['unitExit']:
    raise ValueError('Latest restored source has not passed verification')
restore = evidence('local-restore')
storage = evidence('local-storage-restore')
migrations = schema['passed']
tables = data['tables']
if schema['status'] != 'passed' or data['status'] != 'passed' or len(migrations) != data['migrations']:
    raise ValueError('Verify both database rehearsals before reporting their results')
if not all(t['before'] == t['after'] and t['existingValuesPreserved'] for t in tables.values()):
    raise ValueError('Data preservation check incomplete')
if build['buildExit'] or build['unitExit'] or restore['sourceFingerprint'] != restore['restoredFingerprint']:
    raise ValueError('Build, unit tests or database restore needs review')
if not all(f['restoredBytesMatch'] for f in storage['checks']):
    raise ValueError('File restoration check incomplete')
# Every placement links to the check that exercised it in the candidate.
placements = [
    ('Översikt', 'Skanna kvitto och Nytt uppdrag finns på Hem. På mobil öppnas Kalender i bottenmenyn. Obetalda fakturor visas före veckokalendern och varje rad öppnar fakturan. Free visar månadens användning.', 'implementation-home-unpaid-priority-20261206.json'),
    ('Dokument', 'Välj en eller flera filer i Import. Amida Smart Import läser dem, sedan granskar du innehållet före sparandet. Manuell bilaga, dra och släpp och export finns kvar.', 'implementation-document-picker-final-20261206.json'),
    ('Uppdrag', 'Välj datum i kalendern eller börja med Amida Smart Import. Gemensam plats hör till datumen. Avvikande plats och tider anges för respektive dag.', 'implementation-gig-dates-first-20261204.json'),
    ('Fakturor', 'De fem flikarna och mejlikonen på fakturaraden finns kvar. Fakturarader, kvitton och meddelande redigeras i samma formulär. På mobil öppnar du förhandsvisningen där.', 'implementation-c4-gate-20261204.json'),
    ('Kunder', 'Arkivering tar bort kunden från nya kundval. Historiken finns kvar och kunden kan återställas.', 'implementation-client-archive-browser-20261204.json'),
    ('Utgifter', 'I utgiftsformuläret anger musikern om ett arbetsutlägg betalats med egna pengar och ska ersättas.', 'implementation-expense-personal-20261204.json'),
    ('Statistik', 'Välj Alla år för att jämföra år. Jämförelsen finns på både mobil och dator. Växlar du tillbaka till tidslinjen finns ditt val för löpande summa kvar.', 'implementation-statistics-controls-browser-20261204.json'),
    ('Business', 'I teaminställningarna kan ägaren bjuda in en aktiv medlem att ta över. Mottagaren tackar ja eller nej. På små skärmar finns fullständigt profilnamn och företag i kontomenyn.', 'implementation-owner-invitation-layout-20261205.json'),
]
def render_placement(title, description, file):
    if not (r / file).is_file():
        raise ValueError(f'Missing evidence for {title}: {file}')
    return f'<li><strong>{html.escape(title)}</strong><p>{html.escape(description)} <a href="{html.escape(file)}" aria-label="Testunderlag för {html.escape(title)}">Testunderlag</a></p></li>'

placement_list = ''.join(render_placement(*row) for row in placements)
checkpoints = {task['id']: task for task in rows}
integration = json.loads((r / 'implementation-admin-permissions-231.json').read_text())
renewal = json.loads((r / 'implementation-delayed-standard-renewal-231.json').read_text())
if renewal['archive'] != source['sha256']:
    raise ValueError('Renewal evidence is for a different archive')
blocks=[
 ('E2 / E3 · Nytt säkerhetsfynd','En äldre räkningsfunktion i produktionsstrukturen saknar administratörskontroll. Migration 204 säkrar den och har testats med anonym, vanlig användare, administratör och serverroll i två lokala databaser. Produktion är ännu inte ändrad. Rättningen ska ingå i godkänt införande.'),
 ('E2 · Fakturor','Efter identitetsrättningen 207–209 har åtta ordinarie testflöden passerat: Free, Pro, Business-ägare och medlem på mobil och dator. Skapande, redigering och förhandsvisning fungerar. Migrationerna har provkörts på två lokala kopior. Slutlig behörighetsbedömning återstår.'),
 ('B3 / D3 · Betalningar','I Stripe-test debiterades mellanskillnaden före aktivering av Business. Kortverifieringen slutfördes med tryck i Safari på en fysisk iPhone. Medan fakturan var öppen hade ägaren Pro och medlemmen Free. Efter betald faktura och synk hade båda Business. Första Pro-köp, avbruten återkomst och nedgradering är också testade.'),
 ('C6 / D4 · Business och registrering','Delade uppdrag, fakturor och kvitton finns kvar för teamet efter en medlems kontoavslut. Efterträdaren ska bekräfta eget betalningssätt från nästa förnyelse. Förnyelsetidpunkten är verifierad i Stripe-test med två betalare. Ägarbyte vid avbrott och tidigare ägarens kontoavslut har verifierats tillsammans i testappen. Teamet behöll sitt uppdrag, sin faktura och namnet på utlägget. Ett avbrott efter efterträdarens första betalda förnyelse kunde återhämtas med rätt period och utan extra debitering. Om båda avtalen löper ut utan betalning kan den utsedda efterträdaren granska aktuellt pris och startdag och själv betala i Stripe. Det signerade betalningsbeskedet aktiverade Business och flyttade ägarrollen i testet. Automatisk tilldelning är borttagen. Två nya Free-konton klarade registrering och ny inloggning. Alla 17 äldre testposter låg kvar utan ägare. Två lokala Business-team användes för att verifiera kontoavslut med privata respektive delade uppdrag. Teamägaren kunde öppna originalkvittot efteråt och läsa betalarens namn på utlägget på mobil och dator. D4 är klar. Efter planbyte och omladdning visades rätt plan och lagringskvot för ägare och medlem, och endast Business-ägaren kunde bjuda in.'),
 ('D3 · Avbruten kassa','Återförsöket öppnade en enda kassa efter avbrott före skapandet och gav tillbaka samma Stripe-kassa efter avbrott efter skapandet. Verifierat med testkund, därefter genomfört Pro-köp och aktiverad åtkomst.'),
 ('C6 / D3 · Apple', checkpoints['D3']['blocker'] + ' ' + checkpoints['D3']['next_action']),
 ('Svenska månadspriser','Pro 79 kr och Business 129 kr gäller på både webb och iPhone. Webbens startsida och Stripes båda testkassor har verifierats. Apple-köp och återställning väntar på Babalisk AB.'),
 ('E1 · Mobil och dator', 'Inloggning, översikt och Free-kort har kontrollerats på fysisk iPhone mot Docker. ' + checkpoints['E1']['next_action']),
 ('E2 · Fakturamejl', 'Fakturor och påminnelser kontrollerades i 24 lokala webbläsarfall. En separat provfaktura med PDF på 0 kr skickades via Resend och accepterades av Gmail. Provutskicket använde noreply@stagesub.com. Fakturaknappen använder den sparade adressen amida@stagesub.com. ' + checkpoints['E2']['next_action']),
 ('Lösenordsåterställning och utskick', 'Återställningslänkar har testats lokalt i samma och annan webbläsare, inklusive utgångna och återanvända länkar. Inför publicering återstår aktivering av mejlmallen och kontroll av eventuella påbörjade utskick med oklar status i produktion.'),
 ('D3 · Teamplatser', 'Business har två platser för 129 kr/mån och Business Max tio för 249 kr/mån, inklusive ägaren. De nya platsgränserna och bevarade befintliga platser har provats lokalt. I webbprovet gick en tredje person med efter att ägaren betalat mellanskillnaden via Stripe-test. I två samtidiga försök kunde bara en inbjudan reservera sista platsen. Även vid samtidig anslutning med två tidigare utfärdade länkar tilldelades platsen en gång.'),
 ('E2 · Lokala testresultat', f"{swedish_count(renewal['restoredUnitTests'])} enhetstester passerade från återställningskopian. På den lokala testservern passerade {integration['totalAcrossThreeRuns']} integrationsprov i tolv testserier. Den uppgraderade databasstrukturens behörigheter granskas separat."),
 ('D3 · Max till Standard', f"I Stripe-test gällde Max fram till förnyelsen på {renewal['renewalSEK']} kr. Vid försenat förnyelsemeddelande visade synkroniseringen rätt plan. Båda teammedlemmarna behöll sina platser."),


]
escape=html.escape
parts=[]
for title,body in blocks:parts.append(f'<section><h2>{escape(title)}</h2><p>{escape(body)}</p></section>')
trs=''.join(f'<tr><td>{escape(t["id"])}</td><td>{escape(t["title"])}</td><td>{escape({"done":"Verifierat klart","doing":"Pågår","blocked":"Väntar på beslut/åtkomst","todo":"Inte slutverifierat"}[t["status"]])}</td></tr>' for t in rows)
remaining = c['remainingWork']
work_rows = ''.join(
    f'<li><strong>{escape(item["work"])}</strong> · {item["days"][0]}–{item["days"][1]} dagar'
    f'<p>{escape(item["delivery"])}</p><p><strong>Behöver finnas på plats</strong> {escape(item["dependency"])}</p></li>'
    for item in remaining
)
page=f'''<!doctype html><html lang="sv"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Amida – status inför release</title><style>body{{margin:0;background:#f6f5f1;color:#193039;font:16px/1.6 system-ui,sans-serif}}main{{max-width:920px;margin:auto;padding:32px 20px}}h1{{line-height:1.15}}h2{{font-size:19px}}section{{background:#fff;border:1px solid #dfe4df;border-radius:12px;padding:18px 22px;margin:16px 0}}.status{{font-weight:700;color:#815b20}}table{{width:100%;border-collapse:collapse;font-size:14px}}td{{padding:10px 6px;border-bottom:1px solid #dfe4df;vertical-align:top}}a{{color:#193039}}@media(max-width:600px){{main{{padding:20px 14px}}section{{padding:14px}}}}</style><main><p>Uppdaterad {date.fromisoformat(c["updated"][:10]).isoformat()} · separat testversion</p><h1>Amida inför release</h1><p class="status">Inte redo för publicering</p><p><strong>{done} av {len(rows)} huvudpunkter är verifierat klara.</strong> Återstående punkter är delvis genomförda. Antalet är en checklista, inte en uppskattning av återstående arbetstid.</p><p>Huvuddesignen är införd i testappen. Business-behörigheter, sparning, beräkningar, verklig filanalys och fakturakedjan har kontrollerats inom dokumenterade testfall. Det betyder inte att hela releasekedjan är godkänd.</p><p>Dokumentimporten är verifierad i testmiljön. PDF och bild har valts, analyserats, granskats, sparats, öppnats efter omladdning och hämtats. På fysisk iPhone har ett automatiskt beskuret kvitto och en fil från Filer visats i Amida.</p><p><a href="inforande-checklista.html">Öppna den gemensamma checklistan med bevis</a></p><section><h2>Var finns funktionerna?</h2><ul>{placement_list}</ul></section><section><h2>Vägen till releasebesked</h2><p>{escape(c['estimate'])}</p><ol>{work_rows}</ol></section><h2>Resultat och öppna frågor</h2>{''.join(parts)}<section><h2>Känd PDF-begränsning</h2><p>Arabisk text visas korrekt i de granskade exemplen, men vissa PDF-läsare ger olika mellanrum vid kopiering och sökning. Exakt textsökning och full PDF-tillgänglighet är inte verifierade.</p></section><section><h2>Säker återgång och publicering</h2><p><a href="release-aterstallningsplan-20261205.html">Öppna återställningsplanen och kvarvarande verifieringar</a></p><p>Arbetet ligger i en separat arbetskopia. Utgångsläget och tidigare ändringar är sparade i en separat baslinje. Originalappen ska inte återställas med en generell rensning.</p><p>Den separata källkodskopian återlästes och samtliga {swedish_count(source['restoredFilesVerified'])} filer jämfördes. Det verifierade arkivet är <code>{escape(Path(source["sourceArchive"]).name)}</code>. Den tidigare appens fakturaskrivningar skiljer sig från releaseversionens. Vid fel behöver det berörda skrivflödet stoppas tills en kompatibel återgång eller rättning har verifierats.</p><p>I två lokala repetitioner passerade {len(migrations)} databasändringar ({migrations[0][:3]}–{migrations[-1][:3]}). {sum(t['before'] for t in tables.values())} syntetiska poster i {len(tables)} tabeller behöll sina värden. Fyra adminregler från arkivet fanns kvar efter uppgraderingen. I en separat lokal återläsning matchade {restore['tableCount']} tabeller och {swedish_count(restore['rowCount'])} rader. {len(storage['checks'])} testfiler återlästes och jämfördes byte för byte. En aktuell produktionsbackup och verifiering av produktionsfiler återstår före publicering.</p><p>Inga produktionsmigreringar, riktiga debiteringar eller kundutskick ingår. E4/publicering kräver ditt separata uttryckliga godkännande.</p></section><h2>Alla huvudpunkter före publicering</h2><table><tbody>{trs}</tbody></table><p>Rapporten är ett statusunderlag, inte det slutliga releasegodkännandet.</p></main></html>'''
(r/'release-status-20261205.html').write_text(page)
print('Rendered release status report')
