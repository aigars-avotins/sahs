# Valters — personīgais šaha asistents

Valtera Avotiņa turnīri, nākamās partijas un rezultātu vēsture no chess-results.com (FIDE 11662255). Nav nepieciešama avota API. Lapa vispirms parāda galdiņu, krāsu, pretinieku un kārtas **sākuma** laiku. Sadaļas: Turnīri, Pretinieki un Statistika. Gada un tempa filtri vienādi ietekmē kopsavilkumu, pretiniekus un grafikus; teksta meklēšana sašaurina sarakstus.

## Saudzīga datu ielāde

Visi apmeklētāji izmanto vienu servera kešatmiņu. Poga **Atjaunot**, automātika un jauna cilne nevar apiet servera aizturi.

| Dati | Minimālais intervāls |
| --- | --- |
| Aktīva turnīra spēlētāja kartīte un nākamās kārtas izloze | 30 sekundes (atvērta lapa pati jautā ik pēc 20 s, Cloudflare kešs 10 s; jauna izloze parādās parasti ~30–60 s laikā; pretinieka kopsavilkums seko nākamajā atjaunošanā, lai neaizkavētu pašu izlozi) |
| Aktīvs turnīrs naktī (Rīgā 23:00–07:00), pēc grafika arī dienā bez kārtas, agrāk nekā 1,5 stundas pirms dienas pirmās kārtas un pēc dienas pēdējās | 10 minūtes |
| Valtera kārta galā, citi galdi vēl spēlē (kārtas izlozes lapa; pēc dienas pēdējās kārtas arī visa atjaunošana) | 3 minūtes |
| Izlozes lapa, kad Valtera galdiņš jau zināms (rezultātu rāda kartīte) | 3 minūtes |
| Aktīvā turnīra tabula pēc pabeigtas kārtas (vieta, dalītā vieta, visu punkti) | 15 minūtes; 3 minūtes, ja nesakrīt ar kartīti; pēc nākamās kārtas izlozes vairs netiek lasīta |
| Noslēgta turnīra gala tabula (dalītā vieta, papildrādītāji) | 30 dienas (pirmās 3 dienas pēc beigām — 1 stunda) |
| Spēles grafiks (šodien vai rīt notiekošam turnīram) | 1 stunda |
| Latvijas vēl nesākušos turnīru saraksts (trīs pieprasījumi) un līdz 10 tuvāko turnīru lapas Valtera līmenim | 12 stundas (lapa, ko vēl nekad nav izdevies nolasīt, 1 stunda) |
| Nākamā pretinieka kartīte (viņa šīs dienas partijas, FIDE ID) | reizi kārtā |
| Turnīra apraksts un datumi | 24 stundas (ja beidzies pirms vairāk nekā 3 dienām, 30 dienas) |
| Spēlētāja turnīru meklēšana (un visa atjaunošana, ja neviens turnīrs nenotiek; jauns pieteikums parādās stundas laikā, divi pieprasījumi) | 1 stunda |
| Nākotnes un vēsturisko turnīru kartītes | 7 dienas (aktīvajam turnīram pārslēdzas uz 30 sekundēm) |
| Kartīte un visa atjaunošana pirmās 3 dienas pēc turnīra beigām (vēlu ievadīti pēdējās kārtas rezultāti) | 1 stunda |
| Nākamā pretinieka kartīte (FIDE numuram) un viņa turnīru meklēšana | 7 dienas |

- Vienlaicīgi ienākušie pieprasījumi tiek apvienoti. Avota pieprasījumi ir secīgi, ar vismaz 2 sekunžu atstarpi.
- Nav cron. Atjaunošanu sāk apmeklējums; vienīgais izņēmums ir paziņojumi ar aizvērtu lapu: ja vismaz viens telefons tiem pieteicies un turnīrs notiek, Durable Object alarm pamostas, kad aizture nākamreiz atļauj pārbaudi, tātad pēc tās pašas tabulas. Tas ir tikpat, cik atvērta lapa ar ieslēgtiem paziņojumiem. Citās dienās tas pamostas reizi dienā, 07:00, lai turnīra diena netiktu palaista garām arī tad, ja lapu neviens neatver. Bez abonementiem alarm netiek likts. Ja atjaunošana ilgst vairāk par 10 sekundēm, apmeklētājs uzreiz saņem pēdējos derīgos datus, bet ielāde turpinās fonā (Durable Object alarm to pabeidz arī pēc objekta izlikšanas) un jaunie dati ir nākamajam apmeklējumam. Paslēpta lapa un bezsaistes režīms neaptaujā serveri.
- Pēc pirmās kļūmes atkārtota pārbaude pēc 1 minūtes; secīgām kļūmēm — 2, 4, 8 un līdz 15 minūtēm; kamēr turnīrs notiek, parastai kļūmei ne ilgāk par 2 minūtēm (avota atteikumam aizture netiek saīsināta). Ja neizdevās tikai turnīru meklēšana vai vēl nebeiguša turnīra lapa, pārējais atjaunojas, bet pārbaude tiek atkārtota pēc 15 minūtēm. Avota `Retry-After` vienmēr ir saistošs, arī ja tas ir ilgāks; atpazītai cilvēka pārbaudes lapai — 15 minūšu aizture. Sākotnējais kļūdas iemesls tiek saglabāts un parādīts arī aiztures laikā.
- Avota atteikums (403, 429, 503, `Retry-After` vai cilvēka pārbaude) vienmēr aptur visu ielādes ciklu un nonāk aizturē, arī ja tas notiek neobligātā pieprasījumā (pretinieka kopsavilkums, dalībnieku skaits, turnīra apraksts).
- Citas kļūdas: neatpazīts HTML un cita spēlētāja kartīte neaizstāj iepriekšējos derīgos datus. Ja salūzt viena vēsturiska turnīra lapa, tiek rādīti tās pēdējie derīgie dati vai turnīrs atzīmēts kā daļēji nolasīts, bet pārējie turnīri un notiekošais turnīrs atjaunojas. Notiekoša turnīra kartītes kļūda aptur ciklu, lai netiktu rādīts turnīrs bez partijām; izlozes lapas vai vietu tabulas kļūda ciklu neaptur (paliek iepriekšējā kopija vai kartītes dati). Izlozes un vietu lapas glabājas tikai, kamēr turnīrs notiek.
- Drošības alarm (pabeigt lēnu atjaunošanu pēc objekta izlikšanas) pēc atjaunošanas tiek atcelts vai, ja ir paziņojumu abonementi, pārlikts uz nākamo pārbaudi.
- Aizture, parsētās lapas un pēdējais derīgais kopsavilkums saglabājas pēc servera pārstartēšanas. Arī neveiksmīga pirmā ielāde saglabā aizturi.
- Pirmā ielāde (tukša kešatmiņa) ir lēnāka un vienīgā, kurā apmeklētājs gaida, jo vēsture jānolasa ar pauzēm. Turpmāk avots tiek pieprasīts tikai novecojušajām kešatmiņas daļām.

Avotam nav publicēta API limita, tāpēc šie intervāli nesniedz garantiju pret bloķēšanu. Pieprasījumu biežumu nevajag palielināt, lai kompensētu avota kavētu izlozes publicēšanu.

## Lokāla palaišana / Node serveris

Nepieciešams Node.js 24.

```sh
npm ci
npm run dev
```

Pārlūks: http://127.0.0.1:8080. Node variantā dati glabājas `.cache/valters`; ar `VALTERS_CACHE_DIR` var norādīt pastāvīgu disku. Faila slēdzene koordinē procesus uz kopīga diska. Vairākām neatkarīgām servera mašīnām bez kopīga diska jāizmanto Cloudflare variants: atsevišķi lokālie diski nedod globālu avota limitu. Šis variants nav statiska HTML lapa.

## Cloudflare Workers

```sh
npm run dev:cloudflare
npm run build
npm run deploy
```

`wrangler.jsonc` satur `CHESS_CACHE` Durable Object saistījumu un SQLite migrāciju. Visas Worker instances izmanto vienu objektu `valters-source-v2`, tādēļ apmeklētāju un ierīču skaits nepavairo avota pieprasījumus. Objekts glabā kešatmiņu un aiztures pastāvīgā SQLite storage: viena rinda katrai avota lapai (`cache_entry`) un viena aizturēm un kopsavilkumam (`cache_meta`), tāpēc rakstīšana pārraksta tikai mainītās rindas. Vecais vienas rindas formāts tiek pārnests automātiski. Fonti tiek piegādāti no šīs pašas lapas (`@fontsource-variable` faili ar pašu `@font-face` noteikumiem `src/styles.css`), nevis no Google. Pamata latīņu apakškopa neaptver kombinējamās diakritiskās zīmes, citādi Chrome “ā”, “ī”, “ē” zīmē ar nobīdītu garumzīmi; to pārbauda `tests/fonts.test.ts`.

Cloudflare Git savienojumam: build komanda `npm run build`, deploy komanda `npm run deploy`. Arī `npm run build:cloudflare` paliek pieejama. Parastā būve pēc noklusējuma veido Cloudflare variantu; Node servera būvei jālieto `npm run build:node`. Izvietošanas komanda skaidri izmanto saknes `wrangler.jsonc`, pati palaiž būvi un augšupielādē `dist/server/index.js` kopā ar `dist/client` resursiem; tā nekompilē TanStack pirmkodu ar Wrangler bundleri. Esošam Worker jāsaglabā tā pašreizējais nosaukums laukā `name` (Cloudflare tas ir `sahs`; līdz 2026-12 konfigurācijā bija `valters-sahs`, un manuāls `npm run deploy` būtu izveidojis atsevišķu Worker bez domēna) un esošie domēna/Access iestatījumi. Worker atbild uz `saha.kalns.eu`, `saha.pie.pe` un `sahs.pie.pe` (visi trīs ir Custom Domains vienam Worker).

Katra avota atjaunošana Workers Logs ieraksta vienu JSON rindu `{"event":"refresh", ms, requests, failed, ok, live, nextInSeconds}` (kļūdas gadījumā arī `error`, `failures`), tāpēc pēc turnīra dienas var redzēt, cik pieprasījumu un cik ilgi gāja avotam un kuri neizdevās. Jauna konfigurācija pati nepārceļ domēnu un neizvieto lapu. Ja ieslēgta Cloudflare Access aizsardzība, tā jāpiemēro visai lietotnei, ieskaitot servera funkcijas. Lapā nav savas autentifikācijas.

## Statistikas precizitāte

Nospēlētās un gaidāmās partijas tiek skaitītas atsevišķi. Uzvaras/zaudējumi bez spēles (`+`/`-`) un brīvās kārtas ieskaitās turnīra punktos, bet ne nospēlēto partiju statistikā; brīvā kārta nav pretinieks. Turnīram bez neviena rezultāta netiek rādīta vieta un punkti, jo chess-results pirms 1. kārtas rāda sākuma sarakstu. Krāsu punktu procents izmanto tikai partijas ar rezultātu. Turnīriem glabājas sākuma un beigu datums. Pretiniekiem priekšroka ir FIDE ID, ja tas ir atrodams avota HTML; atšķirīgi ID netiek apvienoti. Bez ID izmanto normalizētu vārdu, federāciju un klubu, lai neapvienotu iespējamos vārdabrāļus. Nosaukumi bez ID tiek piesaistīti zināmam ID tikai tad, ja sakritība ir nepārprotama.

## Paziņojumi un instalēšana telefonā

Manifestam un PNG ikonām ir vietējās adreses. Safari: kopīgošanas izvēlne → pievienot sākuma ekrānam.

Paziņojumi par jaunu pāri nāk arī ar aizvērtu lapu (Web Push, bez ārējiem pakalpojumiem un bibliotēkām; sk. `docs/implementacija.md`). iPhone tas strādā tikai lapai, kas pievienota sākuma ekrānam (iOS 16.4+). Piegādi nodrošina pārlūka push pakalpojums (Google, Mozilla, Apple, Microsoft), tāpēc izslēgtā vai ilgi bezsaistē esošā telefonā paziņojums var nepienākt (izloze un rezultāts glabājas 1 stundu, pārējās ziņas 12 stundas). Atvērta lapa paziņo arī pati, kā līdz šim. Servisa darbinieks pats neaptaujā chess-results.

Servisa darbinieks saglabā arī pēdējo lapu ar tās datiem, tāpēc lapa atveras bez interneta; tad tā rāda, no kura brīža ir dati.

## Drošība

- Lapa atbild tikai uz pielāgotā domēna: `workers_dev` un `preview_urls` ir izslēgti, tāpēc nav `*.workers.dev` kopijas, kas apietu domēna iestatījumus.
- Visas ārējās saites (turnīrs, izloze) tiek pārbaudītas ar `chessResultsHref`: tikai `https` uz chess-results.com un tā `S` serveriem, citādi saite ved uz chess-results sākumlapu.
- Worker pievieno HSTS, `X-Frame-Options: DENY`, `Referrer-Policy` un `Permissions-Policy`. CSP vēl nav, jo ietvara hidratācijas un tēmas skripti ir iekšēji.
- Lapa un ietvara datu pieprasījumi 10 sekundes tiek kešoti Cloudflare malā (`src/lib/edge-cache.ts`). Atkārtota ielāde nepamodina Durable Object; vaicājuma parametri lapai tiek ignorēti, lai ar tiem nevarētu apiet kešu. Pret apzinātu pārslodzi papildus var pievienot Cloudflare WAF ātruma ierobežojumu.
- GitHub Actions ir piesaistītas konkrētiem commit SHA; Dependabot reizi nedēļā atver atjauninājumu PR (nekas netiek apvienots automātiski).

## Pārbaudes

```sh
npm run check
npm run test:runtime
npm run test:deploy
npx playwright install chromium
npm run test:visual
```

Node testi izmanto saglabātus HTML piemērus, kontrolētu pulksteni un viltotu avotu. Tie pārbauda parsēšanu, statistiku, datumu robežas, vienlaicīgus apmeklējumus, servera pārstartēšanu, aiztures un avota atteikumus. `tests/rehearsal.test.ts` paātrinātā pulkstenī izspēlē turnīra nedēļas nogali ar īsto servera kodu, izdomātu chess-results un vienu telefonu: visas ziņas, vietas un pieprasījumu skaitu. Pārlūka testi izmanto izolētu, iepriekš aizpildītu kešatmiņu `.cache/visual`, nevis avota lapu ielādi. Tie pārbauda 375/768/1440 px, abas tēmas, navigāciju, filtrus, ikonas un mierīgas dienas skatu (bez notiekoša turnīra). Push šifrēšanu pārbauda RFC 8291 piemērs baits pa baitam, VAPID parakstu — pārbaude ar publisko atslēgu. GitHub Actions palaiž šīs pārbaudes automātiski.

### TanStack virtuālo moduļu kļūdas izvietošanā

`#tanstack-router-entry`, `#tanstack-start-entry` un `tanstack-start-manifest:v` ir Vite ģenerēti moduļi. Tiem nav jāpievieno manuāli alias ieraksti. Ja vecā Cloudflare būve tos nevar atrast, iestati build komandu `npm run build`, deploy komandu `npm run deploy` un atkārto būvi no jaunākā `main` komita. Deploy saknes konfigurācija ar `no_bundle` izmanto jau sakompilēto rezultātu. Vite adapteris ignorē Wrangler izvietošanas laukus `build`, `no_bundle`, `rules`; Vite izdotais brīdinājums par šiem laukiem ir paredzēts un neaptur būvi.

`npm run test:deploy` pārbauda `wrangler deploy --dry-run` atsevišķā pagaidu direktorijā bez `dist` un `.wrangler`, tādēļ lokāli saglabāta iepriekšējās būves konfigurācija nevar noslēpt šo kļūdu. Pārbaude neko neizvieto un nepieprasa chess-results lapas.

Vecāku turnīru aprakstu avots mēdz paslēpt aiz “Show tournament details”. Šāda lapa netiek uzskatīta par bojātu: sistēma izmanto pieejamos meklēšanas datumus un spēlētāja kartītes, neizraisot visa paneļa atteici vai papildu pieprasījumus apraksta atvēršanai.

`npm run test:runtime` pārbauda noklusēto `fetch` piesaisti un kopīgo kešatmiņu īstā Workers `workerd` izpildvidē (Miniflare). Avota atbildes tiek aizstātas lokāli; ārēji pieprasījumi netiek veikti. Šī pārbaude ir iekļauta `npm run check`.

Avota novirzīšanas pārbaude atbalsta HTTPS `chess-results.com`, `www.chess-results.com` un numurētos `S` serverus (piemēram, `S2.chess-results.com`). Katru novirzīšanas soli pārbauda atsevišķi; citi domēni, nestandarta porti un URL ar lietotāja datiem netiek pieņemti.
