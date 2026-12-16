# BZZR

Echtzeit-Quiz für Spieleabende: ein Moderator, bis zu **6 Spieler**, zwei Modi.

- **Buzzer-Quiz** – Der Moderator zeigt eine Frage (optional mit Bild und live übertragenem System-/Tab-Audio). Wer zuerst buzzert, antwortet. *Richtig* gibt die gewählten 1–10 Punkte, *Falsch* gibt allen anderen +1.
- **TipIt** – Begriffe raten mit Hinweis-Ökonomie: Jedes Set startet mit 15 Münzen, 10 Hinweise (Standardpreise 1–10), höchstens 2 Hinweise pro Spieler. Wer richtig rät, bekommt die übrigen Münzen als TipIt-Punkte. Tipps bleiben geheim, bis der Moderator sie aufdeckt. Sets lassen sich aus einer Textdatei importieren (Format steht im Import-Dialog).

Technik: Node.js, Express 5, Socket.io 4, Vanilla JavaScript (ES-Module), handgeschriebenes CSS ohne Build-Schritt.

## Schnellstart

```bash
npm install
MODERATOR_PASSWORD=geheim npm start
```

Dann im Browser:

| Rolle | Adresse |
|---|---|
| Spieler (Buzzer) | `http://<server>:3000/` |
| Spieler (TipIt) | `http://<server>:3000/tipit.html` – oder Button „TipIt“ |
| Moderator | `http://<server>:3000/moderator.html` (Login mit dem Moderator-Passwort) |
| Moderator TipIt | Button „TipIt-Modus“ im Mod Office bzw. `/tipit.html?mod=true` |

Ohne `MODERATOR_PASSWORD` erzeugt der Server beim Start ein zufälliges Passwort und gibt es in der Konsole aus.

## Konfiguration

Umgebungsvariablen (Vorlage: [`.env.example`](.env.example)). Ab Node 20.12 wird eine `.env` im Projektordner automatisch geladen.

| Variable | Standard | Bedeutung |
|---|---|---|
| `MODERATOR_PASSWORD` | zufällig | Passwort für Mod Office und TipIt-Moderation – **im Produktivbetrieb setzen** |
| `PORT` | `3000` | Port des Webservers |
| `NODE_ENV` | – | `production` aktiviert `Secure`-Cookies und HSTS (Login dann nur über HTTPS) |
| `TRUST_PROXY` | aus | hinter Reverse-Proxy/Hoster mit HTTPS (Render, Railway, nginx …) auf `1` setzen |
| `SECURE_COOKIES` | wie `NODE_ENV` | `true`/`false` – Cookies nur über HTTPS senden |
| `DATA_DIR` | `./data` | Ablage für TipIt-Sets und Spielstand |
| `SESSION_HOURS` | `12` | Gültigkeit einer Moderator-Anmeldung |
| `OFFLINE_PLAYER_MINUTES` | `120` | Offline-Spieler danach automatisch entfernen (`0` = nie) |

**Öffentlich erreichbar betreiben:** immer per HTTPS, mit `NODE_ENV=production`, `TRUST_PROXY=1` (falls ein Proxy davor sitzt) und einem starken `MODERATOR_PASSWORD`.
**Im Heimnetz (http):** `NODE_ENV` nicht auf `production` setzen, sonst funktioniert der Login nicht.

## Daten

Der Server legt in `data/` an:

- `tipit-rounds.json` – alle TipIt-Sets (Begriff, Bonushinweis, 10 Hinweise mit stabilen IDs). Ältere Dateien ohne IDs werden beim ersten Start automatisch übernommen und vorher als `tipit-rounds.backup-<zeit>.json` gesichert.
- `game-state.json` – Spieler, Punkte, Münzen, vergebene Hinweise. Übersteht Server-Neustarts; Spieler kehren über ihr Browser-Token automatisch auf ihren Platz zurück.

`data/` steht in `.gitignore` – für Backups die Dateien direkt sichern.

## Skripte

| Befehl | Zweck |
|---|---|
| `npm start` | Server starten |
| `npm run dev` | Server mit automatischem Neustart bei Codeänderungen |
| `npm test` | Server-, Sicherheits- und TipIt-Tests (Node-Testrunner) |
| `npm run test:browser` | Browsertests mit lokal installiertem Edge (`BROWSER_CHANNEL=chrome` für Chrome, `SCREENSHOT_DIR=…` für Screenshots) |

## Projektstruktur

```
server.js              Einstieg: Express, Sicherheits-Header, Login-Routen, Bild-Endpunkt, Socket.io
lib/config.js          Spielregeln, Grenzwerte, Umgebungskonfiguration
lib/auth.js            Moderator-Login, Sitzungen (HttpOnly-Cookie), Brute-Force-Schutz
lib/game.js            Zentraler, serverseitig maßgeblicher Spielzustand + Persistenz + gefilterte Ansichten
lib/sockets.js         Socket.io-Ereignisse: Rechteprüfung, Rate-Limit, Validierung, Broadcasts
lib/audio-relay.js     Live-Audio: Einstiegspunkt für Späteinsteiger bei begrenztem Speicher
lib/validate.js        Eingabeprüfung (Texte, Zahlen, Bildsignaturen)
views/moderator.html   Mod Office (nur nach Login ausgeliefert)
public/                Statische Seiten, JS-Module, CSS, Schrift, Sounds
public/css/siebdruck.css Gestaltung aller Seiten (handgeschrieben, kein Build-Schritt)
test/                  Server-/Integrationstests
e2e/                   Browsertests (playwright-core)
```

## Sicherheit im Überblick

- Alle Moderator-Aktionen werden **serverseitig** geprüft (Sitzungs-Cookie `HttpOnly`, `SameSite=Strict`, optional `Secure`).
- Login: 5 Fehlversuche pro IP → 15 Minuten Sperre.
- Spieler erhalten nur, was sie sehen dürfen: kein Begriff, keine fremden Hinweistexte, keine Sets, Antworten erst nach dem Aufdecken.
- Punkte und Münzen verwaltet ausschließlich der Server; Clientwerte werden ignoriert.
- Alle Eingaben werden auf Typ, Wertebereich und Länge geprüft; Ausgaben erfolgen per `textContent`.
- Content-Security-Policy ohne Inline-Skripte, WebSocket-Origin-Prüfung, Bildprüfung per Dateisignatur (PNG/JPEG/GIF/WebP, max. 2 MB).

## Live-Audio

Der Moderator teilt im Mod Office **System- oder Tab-Audio** (Desktop-Chrome/-Edge; im Freigabedialog „Audio teilen“ aktivieren). Spieler, die später beitreten, steigen am nächsten Einstiegspunkt des laufenden Streams ein. Browser ohne Unterstützung (z. B. viele iPhones) zeigen einen Hinweis – das Spiel funktioniert dort ohne Audio weiter.

## Lizenzen

Schrift *Archivo* © The Archivo Project Authors, SIL Open Font License 1.1 – siehe [`public/fonts/Archivo-LICENSE.txt`](public/fonts/Archivo-LICENSE.txt).
