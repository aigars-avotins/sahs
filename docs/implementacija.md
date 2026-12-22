# Implementācija

Publiskā lapa ir Cloudflare Worker. Pārlūks nesaņem chess-results sīkdatnes un nelasa avotu tieši. Visi apmeklētāji dala vienu Durable Object `valters-source-v2`.

## Galvenie faili

| Fails | Loma |
| --- | --- |
| `src/styles.css` `.card`, `.glass-btn`, `.glass-btn-on`, `.glass-btn-light`, `.glass-sheen` | Stikls arī saturam (tikai CSS): kartītes ir caurspīdīgs stikls ar gaišu augšmalu un iekšēju spīdumu (bez otra blur, jo tās jau ir uz matētā paneļa); pogas ir stikla “tabletes” (`-on` — izvēlēta vai ieslēgta, zaļa; `-light` — uz zaļās kartītes); kārtu kvadrātiņi un rezultātu apļi patur savu krāsu, virsū spīdums un mala. Nospiežot poga nedaudz saspiežas (izņemot samazinātu kustību). |
| `src/styles.css` `.glass`, `.glass-pine`, `.glass-tab` | Stikla izskats peldošajām vadīklām (tikai CSS: `backdrop-filter` blur + saturate, iekšējās ēnas); bez `@supports` — necaurspīdīgs |
| `src/components/valters-app.tsx` | Piecas sadaļas (arī “Tuvākie” — `NearView`), sadaļu josla (`SideNav`: kreisā ikonu josla / apakšējā josla telefonā), galvene, Aktuālā trīs paneļi, partiju rindas, nākamās partijas bloks |
| `src/components/panels.tsx` | Aktuālā paneļi: nākamā turnīra kalendāra lapiņa (rāda vidējais panelis), mēneša kalendārs, sezonas skaitļi un stabiņi “Turnīrs pēc turnīra”, telefona sezonas rinda (`SeasonGlance`) |
| `src/components/hero.tsx` | Mērķa teikums, kārtas atskaite |
| `src/components/stats-rounds.tsx` | Statistikas atziņa par turnīra pusēm un grafiks “Pa kārtām” |
| `src/lib/chess/scrape.server.ts` | Meklēšana pēc FIDE, turnīru kartītes, izloze, vieta pēc kārtas, nākamie turnīri, pretinieka kopsavilkums |
| `src/lib/chess/parse.ts` | HTML pārveidošana par turnīriem, partijām un izlozes rindu |
| `src/lib/chess/types.ts` | `Tournament`, `NextGame`, `OpponentGlance` |
| `src/lib/chess/config.ts` | Spēlētāja vārds, FIDE numurs, turnīri bez FIDE numura, vietas un sporta klases |
| `src/lib/chess/stats.ts` | Tempa noteikšana (`paceOf`) un filtrētā statistika (`scopedDossier`) |
| `src/lib/chess/coordinator.server.ts` | Kopīgā kešatmiņa, intervāli un kļūdu aizture |
| `src/chess-cache.ts` | Durable Object: 10 s gaidīšana uz atjaunošanu, alarm tās pabeigšanai un paziņojumu pārbaudēm, push RPC |
| `src/lib/chess/insights.ts` | Statistikas aprēķini: filtri, sērijas, pret stiprākiem/vājākiem, turnīra puses, galdi, sporta klases, atkārtotie pretinieki |
| `src/worker.ts`, `src/lib/edge-cache.ts` | Drošības galvenes, 10 s malas kešs lapai un datu pieprasījumiem (atslēgā izvietošanas versija), vienkāršs 404 trūkstošiem `/assets/` failiem |
| `src/lib/push/` | Web Push bez bibliotēkām: šifrēšana un VAPID (`webpush.ts`), abonementi un sūtīšana (`center.ts`), `/push/` ceļi (`routes.ts`), pārlūka puse (`client.ts`) |
| `public/sw.js`, `src/lib/offline.ts` | Service worker: lapas kopija bez interneta, failu kešs, push paziņojumi |
| `src/lib/chess/sql-store.ts` | Kešatmiņa SQLite: viena rinda katrai avota lapai, vecā formāta pārnešana |

## Lapu izkārtojumi

Kartītes un izlozes kolonnas tiek noteiktas pēc virsraksta rindas (`CRg1b` vai `CRng1b`), nevis pēc fiksētām pozīcijām: organizatoriem atšķiras kolonnas “Gr”, reitingi, starta numuri, klubs un galdiņš. Apli (round-robin) kartītē nav “Bo.” kolonnas, un tā izlozes lapa rāda visas kārtas vienā tabulā zem rindām “Round N”, tāpēc tiek ņemta tikai vajadzīgā kārta. Ja izlozes lapā nav ne starta numuru, ne saišu, Valtera vieta tiek atrasta pēc vārda. 2026-12 audits: 8 citu organizatoru turnīros 5 izlozes lapās parasta partija tika nolasīta kā brīvā kārta; testi `corpus-*` (vārdi aizstāti) to sargā.

## Attīstības sadaļas (2026-12)

Visi aprēķini ir `src/lib/chess/progress.ts`, attēlojums `src/components/extras.tsx`.

- **Sporta klases norma.** LŠF “Sporta klašu un titulu iegūšanas noteikumi” (26.02.2024, papildināti 20.08.2024): IV klasei 60% vai 1. vieta nekvalificētu šahistu turnīrā; III — 75% vai 1. vieta IV klases turnīrā; II — 75% vai 1. vieta III klases turnīrā; Šveices sistēmā vismaz 7 partijas; uzvaras bez spēles neskaita; norma noapaļota līdz pusei punkta (.25 un .75 uz augšu); ātrais šahs der. Turnīra klasi nosaka nosaukums (`classOfName`) vai `SPORT_CLASS`; Valtera pašreizējo klasi — jaunākā chess-results tabula (kolonna pirms vārda). Noteikumu oriģinālā saite vairs nedarbojas; izmantota arhīva kopija, tāpēc pirms svarīga lēmuma jāpārbauda LŠF.
- **Pirmais FIDE reitings (ātrais šahs).** FIDE Rapid and Blitz Rating Regulations (spēkā no 01.03.2024): vismaz 5 partijas pret reitingotiem 26 mēnešos (6.1.4), Ra ar diviem 1800 pretiniekiem un neizšķirtiem (7.2.3), Ru = Ra + dp, ne vairāk kā 2200 (7.2.4), publicē no 1400; nulle pirmajā turnīrā neskaitās (7.2.2). Reitinga turnīrs = turnīra lapā “Rating international” vai FIDE-Event-ID, un tikai ātrais šahs (`fideRapid`: `paceOf(timeControl)`; ja temps nav nolasāms — ātrais, ja nosaukumā nav “Blitz”).
- **Dalītā vieta un papildrādītāji** no turnīra tabulas (`parsePlacing`); turnīra laikā arī “ar uzvaru / neizšķirtu” pēc pašreizējiem punktiem. No kuras tabulas vieta nāk turnīra laikā, sk. “Pagaidu vieta”.
- **Dienas grafiks** no “Playing schedule” (`art=14`), beigu laiks = pēdējās kārtas sākums + aptuvenais partijas ilgums no laika kontroles.
- **Nākamie turnīri** no `fed.aspx?fed=LAT` (`federationList`): lapas paša filtri “sākas 7 dienu laikā” un “sākas vēlāk”, plus 50 pēdējie ieraksti (tajos sen izsludināta turnīra vairs nav). Filtrēti pēc Valtera klases līmeņa; lasa līdz 10 tuvāko lapas (`UPCOMING_MAX`, vēl nelasītās vispirms). Ja jau zināma lapa neizdodas, paliek iepriekšējā; lapu, ko nekad nav izdevies nolasīt, prasa vēlreiz pēc stundas. Mainot `POLICY`, sarakstu nolasa uzreiz; “Pieteikts”, ja turnīrs jau ir viņa meklēšanas rezultātos; pieteiktie un nepieteiktie vienā sarakstā pēc sākuma datuma; `.ics` kalendāram visiem, arī pieteiktajiem. No nosaukuma (`displayTournamentName`) izņem datumu, lai kurā vietā un pierakstā tas būtu, sarakstos (`shortTournamentName`) arī pēdiņas; datumus raksta `formatDates`.
- **Sērijas** (piemēram, “Build Your Dreams” posmi) grupētas pēc nosaukuma sākuma.
- **Rezultāta attēls** (1080×1350 PNG, `navigator.share` vai lejupielāde): fonā lapas šaha galdiņa foto (`/bg.jpg`) zem tumši zaļa pārklājuma; augšā torņa ikona (`/icon-512.png`), vārds un FIDE numurs; bez datu avota uzraksta.
- **Pretinieka diena**: viņa šī turnīra rezultāti un kopīgie pretinieki ar Valteru.
- **Mērķis turnīram** glabājas tikai šajā ierīcē (`localStorage`).
- **Brīvā kārta normā** netiek skaitīta (`games.filter(isPlayed)`), jo LŠF par to nekā nesaka; `byeFlip` pārrēķina normu ar brīvo kārtu kā partiju un piezīmi rāda tikai tad, ja iznākums mainās.
- **Notiekošs turnīrs** (`isRunning`, `allRoundsDone`, `roundsSoFar` failā `progress.ts`): kamēr ir kārtas priekšā, punkti ir “no nospēlētajām” visur (Sezona, Statistika, Sporta klases, sērijas), vieta nav labākā vieta un kartei nav kausa. Kad visām kārtām ir rezultāts, turnīrs ir beidzies arī beigu dienā: `shouldWatch` ir nepatiess, `refreshInterval` dod `FINISH_TTL`, un, ja arī pārējie galdi ir pabeigti (`isOver`), kartei nav zīmes “Notiek”.
- **Normas mēģinājumi** ar par maz partijām netiek rādīti kā “pietrūka 0” (`shortBy` ir `null`, ja partiju mazāk par 7); nākamā turnīra mērķis tiek rādīts tikai, ja `norm.possible`.
- **Gads skaitļos** (`yearInNumbers`, `YearCard`; attēls ar to pašu `shareImage` kā turnīra rezultāts, tikai cits `ShareSpec`).
- **Pretinieka partijas un krāsas** (`OppDay`, `colourOutlook`; vārdi `resultWord`, `colorWord` un `meetings` ir failā `parse.ts`, kopīgi lapai un paziņojumiem), **FIDE turnīru žurnāls** (`fideSteps`: reitinga partijas katrā turnīrā, kopā un aplēse vai reitinga izmaiņa pēc tā).
- **Labākā vieta** (`bestPlace`, `officialPlace`) ņem oficiālo vietu `rank`; ja tās nav, rezultātu tabulas “Rk.” (`placing.rank`), un tikai tad tabulas vietu, ja tā nav dalīta. Arī kopīgojamajā attēlā, sērijas tabulā un vietas teikumā (“15. vieta. Ar tikpat punktiem … 11.–18. vieta.”) galvenā ir oficiālā vieta pēc papildrādītājiem, nevis punktu vienādības diapazons; `placeText` diapazonu (“6.–12.”) dod tikai tad, ja precīzā vieta nav zināma.
- **Starta numurs** (`snr`) nāk no meklēšanas, kas glabājas stundu. Pirms 1. kārtas rīkotājs var pārkārtot starta sarakstu; ja spēlētāja kartē tad ir cits vārds, lapa uzreiz meklē vēlreiz (bez keša), ņem jauno numuru un to atceras (`snrfix:`), kamēr turnīrs notiek. Tikai ja arī jaunajā meklēšanā numurs nemainās, paliek kļūda “Spēlētāja identitāte neatbilst”.
- **Apakšējā josla telefonā**: kamēr raksta meklēšanas laukā, tā ir paslēpta (citādi tā stāv virs tastatūras); pēc tastatūras aizvēršanas, atgriežoties lapā vai pēc dalīšanās loga lapa par 1 px paritina un atpakaļ, jo iOS Safari (sevišķi sākuma ekrāna lietotnē) mēdz atstāt fiksētās joslas ekrāna vidū.
- **Turnīra puses un kārtas** (`insights.ts`): `phaseFinding` (vismaz 6 partijas katrā pusē, starpība vismaz 15 procentpunkti), `byRound` un `opponentsByHalf`. Pretinieka spēku mēra ar viņa punktiem turnīra beigās daļā no kārtām, tikai noslēgušos turnīros (visām kārtām ir rezultāts).

## Malas kešs un izvietošana

Būves faili (`/assets/*`, nosaukumā satura jaucējs) tiek kešoti gadu (`public/_headers`: `immutable`). Saites priekšskatījums: `public/og.png` (1200×630, tas pats izskats kā kopīgojamajam attēlam) un `og:*` tagi failā `__root.tsx`.

`GET /calendar.ics` (`src/lib/calendar.ts`, `calendarRoute` failā `worker.ts`) ņem datus no Durable Object un atdod iCalendar ar Valtera turnīriem (pēdējais gads un nākotnes), `Cache-Control: public, max-age=1800`; rindas virs 75 baitiem tiek turpinātas nākamajā rindā ar atstarpi (`fold`, RFC 5545), un, ja Durable Object neatbild, atbilde ir 503 ar `Retry-After: 600`; tas pats `icsFile` taisa arī viena turnīra lejupielādi.

Avota kešā (`memo`) neizdevusies lapa tiek atzīmēta (`fail:<atslēga>`); ja tai ir vecā vērtība (`keepStale`) vai tā ir neobligāta (`optional`: turnīra lapa, noslēguša turnīra kartīte, grafiks, pretinieka kartīte, FIDE meklēšana, dalībnieku skaits, rezultātu tabula), to neprasa vēlreiz, kamēr nav pagājis tās TTL, ne ilgāk par 15 min. Obligātai lapai bez kopijas paliek koordinatora atkārtojums (1 min un vairāk).

Lapa un datu pieprasījumi glabājas Cloudflare malas kešā 10 s. Atslēgā ir `CF_VERSION_METADATA.id` (`version_metadata` failā `wrangler.jsonc`), tāpēc pēc izvietošanas mala nedod iepriekšējās versijas lapu, kas norāda uz vairs neesošiem CSS un JS failiem. Esošos failus Cloudflare atdod pirms Worker; ja `/assets/` pieprasījums nonāk līdz Worker, faila šajā versijā nav, un atbilde ir vienkāršs `404` ar `Cache-Control: no-store`, nevis HTML kļūdas lapa.

## Bez interneta

`public/sw.js` tiek reģistrēts katrā apmeklējumā (`keepOfflineCopy`). Lapa (`/`) nāk no tīkla; kopija tiek saglabāta pēc katras veiksmīgas ielādes. Bez tīkla, ar `5xx` vai ja serveris neatbild 3 s (vājš Wi-Fi turnīra zālē), tiek rādīta saglabātā kopija; vēlā atbilde to aizstāj nākamajai reizei, un atvērtā lapa pati prasa svaigus datus (sk. zemāk). `/assets/` faili nāk no keša (nosaukumi mainās ar katru būvējumu), pārējie pastāvīgie faili no keša ar atjaunošanu fonā; glabā ne vairāk kā 80 failus. Katrā apmeklējumā lapa nosūta service worker jau ielādēto failu sarakstu, lai saglabātos arī pirmais apmeklējums. Servera funkcijas un `/push/` netiek kešotas. Ikonu saitēm (`__root.tsx` un `manifest.webmanifest`) ir `?v=rook`, lai Safari, kas ikonas glabā savā kešā, pēc zirdziņa nomaiņas ielādētu torni; ja ikonu atkal maina, jāmaina arī šī vērtība. Ja dati ir veci, lapa pati atjauno vienreiz: pēc ielādes, atgriežoties cilnē vai atgūstot savienojumu (turnīra laikā, ja dati vecāki par 2 min, citādi par 70 min); taimera nav.

## Paziņojumi ar aizvērtu lapu

Web Push (RFC 8291 `aes128gcm`, RFC 8292 VAPID ES256) ar WebCrypto. VAPID atslēgu pāri Durable Object izveido vienreiz un glabā savā SQLite (`push_meta`); `sub` ir `https://saha.kalns.eu`. Abonementi ir tabulā `push_subscription`: pieņem tikai `https` adreses pie `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com` un `*.notify.windows.com`, ar pareiza garuma atslēgām; ne vairāk kā 100 (kad pilns, jaunus atsaka — vecie, tātad ģimenes telefoni, netiek izstumti; mirušie aiziet pie nākamās sūtīšanas), ne vairāk kā 30 jaunu stundā. `POST /push/subscribe` un `/push/unsubscribe` pieņem tikai no šīs vietnes (`Origin`), līdz 4 KB.

Pēc katras veiksmīgas atjaunošanas `announce` ņem `announcements` (secība: rezultāti, pāri, kopsavilkumi) un `toSend` (ja kopsavilkums un tā turnīra pēdējais rezultāts ir jauni reizē, rezultāts kļūst par kopsavilkuma pirmo rindu) un nosūta katru vēl neredzētu pāri (`pairingMessages`: galds, krāsa, sākums, iepriekšējās partijas pret pretinieku pēc `meetings`, viņa punkti; to pašu tekstu rāda arī lapas paziņojums), kārtas rezultātu (bez brīvajām kārtām; pēdējam — nākamās kārtas laiks no grafika) (`roundResults`, atslēga `res|<turnīrs>|<kārta>|<punkti>` — labots rezultāts tiek sūtīts vēlreiz; tikai šodienas turnīriem un, ja ir grafiks, tikai šodienas kārtām, lai izvietošana nesūta vecas kārtas; `tag` `valters-result`) un dienas kopsavilkumu (`daySummaries`, atslēga `day|<turnīrs>|<datums>`, `tag` `valters-day`) visiem abonementiem (`Urgency: high`; `TTL` pārim un rezultātam 1 h, pārējām ziņām 12 h); pirmā reize pēc izvietošanas tikai atceras jau publicētos pārus. Abonementa kolonna `only_pairings` (pievienota ar `ALTER TABLE`, ja tās nav; vecie abonementi — 0) nozīmē “tikai pāri”: lapa to sūta kā `only: "pairings"` kopā ar abonementu (`valters-alert-kinds` šajā ierīcē) un atjauno, mainot izvēli. Uz `400/403/404/410` abonements tiek dzēsts. Pārim ir tas pats `tag` (`valters-next`) kā lapas paziņojumam (service worker ņem `tag` no ziņas, ja tas ir `valters-…`); ja tieši šis pāris jau ir redzams, tas tiek aizstāts klusi, jauns pāris zvana. Jauns ziņu veids (`morning`, `entry`), ko iepriekšējā versija nepazina, pirmajā reizē tiek tikai atcerēts (`push_meta.kinds`), lai jau esošie pieteikumi nenāk kā jaunumi; `kinds` uzreiz saņem visus `ANNOUNCEMENT_KINDS`, arī tos, kuriem tobrīd nav ziņas, citādi pirmā īstā ziņa (piemēram, pirmais rīta paziņojums) tiktu uzskatīta par vecu. Atjaunots abonements no service worker sūta `previous` (vecā adrese), un serveris pārņem tā `only_pairings`. Kamēr ir vismaz viens abonements, Durable Object `alarm` vienmēr ir likts (`plan` failā `chess-cache.ts`): ja `shouldWatch` ir patiess, uz brīdi, kad koordinators nākamreiz atļauj pārbaudi, citādi uz nākamo 07:00 Rīgas laikā (`morningWake`), jo Valteru var pieteikt arī pēc pēdējā apmeklējuma. Pārbaude, kas neizdevās vai ir nepilna (`incomplete`: nav nolasīta turnīru meklēšana vai vēl nebeiguša turnīra lapa), tiek atkārtota, tiklīdz beidzas aizture (parasti ne vēlāk kā pēc 15 min), nevis nākamajā rītā. Naktī (`isNight`, 23:00–07:00) rīta ziņa un “Valters pieteikts” netiek sūtītas un paliek jaunas līdz 07:00; pieteikuma ziņa gaida arī turnīra lapu (`partial`), jo bez tās zināma tikai pēdējā diena. Lapa atjauno abonementu katrā apmeklējumā, ja paziņojumi ir ieslēgti.

## Nākamā partija

Aktīvam turnīram vispirms tiek lasīta Valtera kartīte (`art=9`). Ja tajā ir partija bez rezultāta, tā ir nākamais pāris. Papildus tiek lasīta kārtas izloze (`art=2`), lai paņemtu galdiņu, krāsu un kārtas sākuma laiku. Izlozes publicēšanas laiku chess-results nedod, tāpēc lapa to nerāda.

Īstajās chess-results lapās rindas ir `CRg1`/`CRg2` (ne `CRng`), un kolonnas tiek noteiktas pēc galvenes rindas (`CRg1b`: "White", "Result", "Black", "Pts.", "Club/City"); saites ir ar `&amp;snr=`. Ja izlozes lapā redzama cita kārta (vēl neizlozēta kārta), tās vieta netiek izmantota.

**Brīvā kārta (bye).** Kartītē tās rindai nav krāsas un rezultāts ir "- 1" (arī "- ½", "- 0"); punkti tiek ieskaitīti uzreiz pēc izlozes. Tā nekad nav “nākamā spēlējamā” partija, netiek skaitīta nospēlēto partiju statistikā, bet ieskaitās turnīra punktos. Kamēr nākamā kārta nav izlozēta, nākamās partijas kartē rāda “Brīva kārta, 1 punkts ieskaitīts”. Teksts atkarīgs no punktiem: 1 punkts — nepāra dalībnieku skaits; ½ — izlaista kārta ar pusi punkta; 0 — “Nav izlozēts” (punkti netiek ieskaitīti). Paziņojuma virsraksts brīvai kārtai ir “Brīva kārta”. 2026-11-28 bye netika atpazīts, tāpēc lietotne palika uz 5. kārtas arī pēc 6. kārtas.

Pretinieka FIDE numurs izlozes rindā parasti nav. Tas tiek lasīts no pretinieka kartītes lauka `Fide-ID`, ja rindā ir `snr`. Pēc tam `spielersuche` tiek izsaukta ar šo numuru. Rezultāts ir `OpponentGlance`: turnīru skaits, labākā vieta un trīs jaunākie turnīri. Gan pretinieka kartīte (`opp:<turnīrs>:<snr>`), gan meklēšana (`glance:<FIDE>`) tiek kešotas ar vēstures intervālu, lai katra atjaunošana tās neatsauktu no jauna; ieraksti tiek izmesti pēc 7 dienām. Nākamās partijas kartē pie pretinieka ir arī viņa punkti šajā turnīrā.

Iepriekšējās savstarpējās partijas netiek meklētas pretinieka profilā. Tās tiek saliktas no Valtera jau ielādētajām partijām pēc vārda.

## Ko UI dara lokāli

Partiju rindā rezultāta aplis ir 2.25rem; no `sm` platuma blakus ir vārds, bloks 8rem. Mobilajā rindā kreisā atkāpe ir noņemta, lai vārds sakrīt ar pirmo rezultāta lauciņu.

Kārtas sākuma datums nāk no izlozes lapas teikuma “Round N on YYYY/MM/DD at HH:MM” (`parseRoundDate`), laiks tiek pārrēķināts no Rīgas laika ar `rigaInstant`, un atskaite atjaunojas ik pēc 30 sekundēm. Galvenes josla Aktuālajā ir pārklājums zem galvenes (neietekmē lapas plūsmu), un to parāda `IntersectionObserver`, kad nākamās partijas karte vairs nav redzama. Galvenes sašaurināšanai ir histerēze (64 px / 8 px), lai augstuma maiņa neizraisītu svārstības. Teksts uz zaļajām kartēm izmanto `--color-on-pine`, kas abās tēmās paliek gaišs.

Pretinieku sarakstā tie, kas sastapti vairākas reizes, tiek apvienoti pēc salocīta vārda (`foldName`), nevis pēc FIDE numura, jo iesācējiem tā bieži nav. Gada un tempa filtrs pārrēķina pretiniekus ar `scopedDossier`, tāpēc “N×” skaita tikai nospēlētās partijas arī filtrētā skatā. Lokālās glabātuves piekļuve iet caur `safeStorage`, lai bloķēta glabātuve neapturētu lapu. Zirga poga izsauc lapas pārlādi, kas atgriež Aktuālo.

## Pārbaudes

`npm run check` palaiž parsera testus un runtime pārbaudi ar viltotu avotu. Push šifrēšanu pārbauda RFC 8291 piemērs baits pa baitam. Pārlūka testi nelasa chess-results (sēklas `nextAllowedAt` ir pēc 24 h); viens tests uz brīdi aizstāj sēklu ar mierīgas dienas datiem. `tests/rehearsal.test.ts` (palīgi `tests/rehearsal.ts`) izspēlē turnīra nedēļas nogali: īstais Durable Object kods pret izdomātu chess-results, viens telefons un pulkstenis, kas lec uz nākamo taimeri. Tas pārbauda ziņas un to laiku, katru parādīto vietu pret patieso tabulu, kļūdas 07:00 un pieprasījumu skaitu. Izvietošana ir `npm run deploy` no `main`.

## Aktuālais telefonā

Telefonā Aktuālais ir saīsināts līdz apmēram diviem ekrāniem. Klases un FIDE progress ir pa vienai rindai (`ProgressLines` failā `extras.tsx`), pilnās kartes ir Statistikā. Sezona līdz `lg` ir viena rinda (`SeasonGlance`), skaitļi un stabiņi no `lg`. Mēneša režģis līdz `lg` ir paslēpts aiz pogas, ja mēnesī ir turnīri; saraksts ir pirmais (`order`). Rindās, kur nosaukums tiek apgriezts, izmanto `compactTournamentName` (`parse.ts`): tas izmet datumu un klases apzīmējumu (“3.sp. kl. klasif. turnīrs”, beigās arī “III sporta klasēm”) un patur posmu, jo tieši posms atšķir sērijas turnīrus. Klase paliek, ja bez tās nosaukums zaudē jēgu (“III sporta klase un augstāk”, “līdz 3. sporta klasei”). Tēmas poga ir atsevišķs komponents `ThemeToggle`; galvenes un kājenes eksemplāri sinhronizējas ar notikumu `valters-theme`. Stabiņi “Turnīrs pēc turnīra” ir tumši pēc `normFor(t).met`, nevis pēc 75%, jo IV klases normai ir 60%.

## Aktuālais datorā

Režģis: `lg` — divas kolonnas, vidējais panelis un sezona kreisajā (`lg:col-start-1`, rindas 1 un 2), kalendārs labajā pār abām rindām (`lg:row-span-2`); `xl` — trīs kolonnas 1.3 : 1 : 0.9 secībā mērķis, kalendārs, sezona. `items-start` visos platumos, lai paneļi neizstieptos tukši. Mērķa punkti ir `NextCard` apakšā (`normFor` nākamajam turnīram), tāpēc `Hero` tad rāda tikai virsrakstu. Sadaļu joslā nosaukumi ir redzami arī kreisajā joslā. Stabiņu parakstā un mēneša sarakstā izmanto `compactTournamentName`, kas izmet arī “(III sporta klase)”; klase mēneša sarakstā ir zīmīte no `sportClass`.

Pagaidu vieta: kad Valtera partija ir beigusies un nākamā kārta vēl nav izlozēta (jebkurā kārtā, ne tikai pēdējā), `tournamentData` nolasa šīs kārtas izlozes lapu (`roundend:<id>:<kārta>`, ik pēc dažām minūtēm, pēc pabeigšanas — reti) un `roundFinished` pārbauda, vai rezultāts ir uz visiem galdiem (brīvās kārtas neskaita). Kamēr nav, turnīrs ir `provisional`: `isRunning` to uzskata par notiekošu, `daySummaries` gaida ar “Dienas kopsavilkums” un “Turnīrs beidzies”, pēdējās kārtas rezultāta paziņojumā nav vietas, atjaunošana ik pēc 3 min (`PROVISIONAL_TTL`), ja dienas kārtas Valteram ir galā. Iemesls: 19.12.2026 Valtera kartē bija 10. vieta, kamēr citi vēl spēlēja; galīgā bija 12. Ja lapu neizdodas nolasīt, vieta paliek pagaidu.

Vieta pēc kārtas: tabula tieši pēc šīs kārtas (`ranking:<id>:<kārta>`, `art=1&rd=N`) tiek lasīta tikai tad, kad kārta ir pabeigta vai nākamā jau izlozēta. Kārtas vidū gan tabula bez `rd`, gan vieta kartītē jau skaita citu galdu jaunos rezultātus, tāpēc tās neder. Ja tabulā Valteram ir citi punkti nekā kartītē (tiesnesis labojis rezultātu), tabulu nerāda un pēc 3 min prasa vēlreiz. Tiklīdz nākamajā kārtā ir pirmais rezultāts, chess-results iepriekšējās kārtas tabulā visi papildrādītāji ir nulles: tad zināma tikai dalītā vieta (`placing.rank` nav), un lapa rāda diapazonu.

Pārbaužu biežums turnīra laikā (`liveInterval`): 30 s; pēc grafika 10 min dienā bez kārtas, agrāk nekā 90 min pirms dienas pirmās kārtas (`WARM_UP`) un pēc dienas pēdējās; 3 min, kamēr spēlē tikai citi. Bez grafika visu dienu ir 30 s. Ja notiek vairāki turnīri, der īsākais intervāls; naktī vienmēr 10 min.

Vienas kolonnas režģi: `styles.css` (`@layer base`) dod katram `.grid` bez `grid-cols-*` kolonnu `minmax(0, 1fr)`, lai garš kluba nosaukums vai daudzi datumi nepaplašina paneli (telefonā Pretinieki bija 443 px platumā 334 px panelī).

Sadaļa adresē: `usePageTab` (`valters-app.tsx`) lasa `location.hash` un klausās `popstate`; adresi maina ar pārlūka paša `History.prototype.pushState`, jo maršrutētājs pārtver `history.pushState` un ielādētu datus no jauna.

Veci dati pie atvēršanas: `useCatchUp` pārbauda pēc 3, 20, 60 un 120 s, kamēr dati ir vecāki par robežu. Serveris atbild ar vecajiem datiem, ja atjaunošana ilgst vairāk par 10 s, tāpēc ar vienu jautājumu lapa varēja palikt pie “pirms 4 h”.

Rezultāta un gada attēlā (`shareImage`) garas rindas tiek samazinātas (`fitLine`), lai tās nepārklājas un nebeidzas ārpus attēla. `.panel-title` ir `@layer components`, lai `mb-0` uz elementa darbojas.
