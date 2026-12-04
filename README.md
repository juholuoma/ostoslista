# Ostoslista

Kauppalista-appi ruokakunnille. Mobiili-PWA (Android- ja iPhone-Chrome) + työpöytä, ei build-vaihetta.

| Vaatimus | Toteutus |
|---|---|
| Toimii tietokoneella ja mobiilissa | Responsiivinen staattinen PWA (`docs/`), asennettavissa aloitusnäytölle |
| Emojit automaattisesti tai per tuote | `docs/dict.js` arvaa emojin ja osaston suomenkielisestä nimestä. Napauta emojia ja valitse omasi. Valinta muistetaan ruokakunnalle |
| Multi-tenant, ruokakunta = tenant | `households` + `members`, kaikissa tauluissa RLS (`is_member`). Liittyminen kutsulinkillä tai -koodilla |
| Kuittaus | Ympyrä rivin vasemmalla, kuitatut siirtyvät "Ostettu"-osioon |
| Aiemmin ostetut oikealle | Oikea paneeli (mobiilissa välilehti) = `item_memory`, jaoteltu osastoittain, napautus lisää listalle |
| Vanhat listat | "Päätä ostokset" arkistoi listan, 🕘-painikkeesta näkee historian ja voi lisätä kaiken uudelleen |
| Kaupan järjestys | 🏬 Tallennettavat osastojärjestykset per kauppa, lista järjestyy niiden mukaan |
| Sähköposti-inbox | Edge Function `inbox`, ks. alla |

## Kokeile heti (demotila)

`docs/config.js`:n `SUPABASE_URL` tyhjänä sovellus toimii yhdellä laitteella localStoragen varassa.

```powershell
cd docs; python -m http.server 8765   # http://localhost:8765
```

## Tila

Supabase-projekti `ostoslista` (`vxqdcymhddvqdvtrtwxn`, eu-north-1) on luotu, skeema ajettu, `inbox`-funktio julkaistu ja `docs/config.js` osoittaa siihen. Jäljellä ovat vaiheet 2, 4 ja 6 sekä `INBOX_SECRET` (Dashboard → Edge Functions → Secrets). Ilman sitä funktio vastaa aina 403.

## Käyttöönotto (jaettu versio)

1. Luo Supabase-projekti. Aja `supabase/migrations/0001_init.sql` (SQL editor tai `supabase db push`).
2. **Auth → Email Templates → Magic Link**: lisää viestiin `{{ .Token }}`, esim. `Kirjautumiskoodisi: {{ .Token }}`. Sovellus kirjautuu 6-numeroisella koodilla, koska se toimii luotettavasti myös iPhonen aloitusnäyttö-PWA:ssa. Oletuslähettäjä on rajoitettu, joten aseta oma SMTP.
3. Täytä `docs/config.js`: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (julkinen avain) ja `INBOX_DOMAIN`.
4. Julkaise `docs/` mihin tahansa HTTPS-staattiseen hostiin (Cloudflare Pages, Netlify, GitHub Pages…).
5. Edge Function:
   ```
   supabase functions deploy inbox --no-verify-jwt
   supabase secrets set INBOX_SECRET=<pitkä-satunnainen-merkkijono>
   ```
6. Sähköpostin vastaanotto: lisää domainille inbound-palvelu (esim. Postmark Inbound) ja aseta sen webhookiksi
   `https://<projekti>.supabase.co/functions/v1/inbox?secret=<INBOX_SECRET>`.
   Osoite on `<ruokakunnan-token>@<INBOX_DOMAIN>`, ja se näkyy kopioitavana ⚙️-valikossa.
   Funktio hyväksyy myös yksinkertaisen JSONin `{ "token": "...", "text": "maito\nleipä", "subject": "..." }` (Zapier, Make, curl).

## Huomioita

- Inbox-osoite on salaisuus: kuka tahansa, joka sen tietää, voi lisätä tuotteita listalle. Lähettäjää ei tarkisteta.
- Iconi on SVG. iPhone käyttää aloitusnäytölle PNG:tä parhaiten, joten lisää halutessasi 180×180 `apple-touch-icon.png`.
- Reaaliaikainen synkronointi ruokakunnan jäsenten välillä käyttää Supabase Realtimea.
