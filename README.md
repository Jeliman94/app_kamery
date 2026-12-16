# app_kamery

Webová aplikace pro návrh rozmístění kamer v půdorysu.

## Spuštění

```bash
npm install
npm run dev      # vývojový server na http://localhost:5173
npm run build    # produkční build do dist/
npm run lint
```

Stack: React 19 + TypeScript, Vite, kreslení přes [Konva](https://konvajs.org/) (`react-konva`).

## Co umí první verze

- **Nahrání půdorysu** – obrázek PNG / JPG / SVG / WebP jako podklad. Kreslit lze i bez obrázku (prázdná plocha 40 × 30 m).
- **Měřítko** – nástroj *Měřítko*: kliknete na dva body se známou vzdáleností a zadáte délku v metrech.
  Po změně měřítka zůstanou kamery a zdi na stejném místě obrázku, dosah kamer zůstává v metrech.
- **Kamery** – nástroj *Kamera* (klik = nová kamera). V panelu vpravo: název, směr, úhel záběru, dosah, poloha.
  Směr a dosah jdou nastavit i tažením bílého úchytu na konci osy záběru. Zorné pole se kreslí jako výseč.
- **Zdi** – nástroj *Zeď*: klikáním kreslíte navazující úsečky, Esc / pravé tlačítko ukončí,
  Shift přichytí na 45°, konce se přichytávají k existujícím zdem. Zdi stíní zorné pole kamer.
- **Ukládání** – projekt se průběžně ukládá do prohlížeče (IndexedDB) a obnoví se po načtení stránky.
  *Export JSON* / *Import JSON* uloží nebo načte celý projekt včetně obrázku.

Ovládání: kolečko = přiblížení, tažení prázdného místa (nástroj Vybrat) = posun, Delete = smazat vybraný prvek,
klávesy V / K / Z / M přepínají nástroje.

## Pokrytí a export

- **Stínění zdmi** – zorné pole každé kamery je polygon oříznutý zdmi a dosahem (`src/coverage.ts`).
- **Slepá místa** – plocha uvnitř zdí rozdělená do mřížky (0,1–0,25 m podle velikosti plánu); buňky,
  které nevidí žádná kamera, jsou červené. V panelu *Pokrytí* je procento pokryté plochy a m² slepých míst.
- **Hustota pixelů (DORI)** – podle ČSN EN 62676-4: identifikace ≥ 250 px/m, rozpoznání ≥ 125,
  pozorování ≥ 62, detekce ≥ 25. Zóny se kreslí v zorném poli, v panelu kamery jsou vzdálenosti pro každou úroveň.
- **Předvolby kamer** – 2/4/8 Mpx s ohniskem 2,8–12 mm. Rozlišení, ohnisko i úhel záběru jdou přepsat ručně.
- **Export PNG / PDF** – půdorys s pokrytím, legendou a tabulkou kamer. PDF je A4 (na šířku nebo na výšku).

### Předpoklady výpočtu pokrytí

- Zdi jsou neprůhledné v celé délce; dveře a okna se neuvažují (průchod = mezera mezi zdmi).
- Výpočet je 2D: výška montáže, sklon kamery a mrtvá zóna pod kamerou se nepočítají.
- „Vnitřek“ se odhaduje automaticky: bod je uvnitř, když paprsky do aspoň 13 ze 16 směrů narazí na zeď.
  Bez zdí se bere celá plocha. Velké otvory v obvodové zdi proto mohou část místnosti vyřadit.
- Ohnisko → úhel záběru se přepočítává pro čip 1/2,8″ (šířka 5,57 mm); skutečné kamery se mohou o pár stupňů lišit.
- Hustota pixelů počítá s vodorovným rozlišením a šířkou záběru `2·d·tan(FOV/2)` (pro FOV ≥ 180° délka oblouku).
- Text v PDF je součástí obrázku (standardní písma PDF neumí češtinu), nejde ho označit ani kopírovat.

## Datový model (`src/model.ts`)

Všechny polohy jsou v **metrech**, počátek je levý horní roh obrázku, osa x vpravo, osa y **dolů**.
Úhly ve stupních, 0° = vpravo, kladně **po směru hodinových ručiček**.

```jsonc
{
  "format": "kamery-project",
  "version": 1,
  "name": "Nový projekt",
  "background": { "dataUrl": "data:image/png;base64,…", "widthPx": 800, "heightPx": 500 }, // nebo null
  "pxPerMeter": 50,            // měřítko: px obrázku na 1 m
  "scaleCalibrated": true,
  "walls":   [{ "id": "wall_…", "x1": 2, "y1": 2, "x2": 6, "y2": 2 }],
  "cameras": [{ "id": "cam_…", "name": "Kamera 1", "x": 2, "y": 8,
                "angleDeg": 315, "fovDeg": 90, "rangeM": 8.5,
                "resolutionPx": 1920, "focalMm": 2.8, "preset": "2mp-28" }]   // poslední 3 nepovinné
}
```

## Předpoklady první verze

- Výchozí měřítko před kalibrací je 50 px = 1 m (v panelu označeno jako „nenastaveno“).
- Výchozí kamera: úhel záběru 90°, dosah 10 m, směr vpravo.
- Pracuje se s jedním projektem v prohlížeči; víc projektů = export/import JSON.
- PDF půdorysy zatím nejsou podporované (stačí převést na obrázek).
- Bez undo/redo.
