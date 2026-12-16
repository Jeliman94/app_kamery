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
  Shift přichytí na 45°, konce se přichytávají k existujícím zdem. Zatím se jen kreslí, zorné pole nestíní.
- **Ukládání** – projekt se průběžně ukládá do prohlížeče (IndexedDB) a obnoví se po načtení stránky.
  *Export JSON* / *Import JSON* uloží nebo načte celý projekt včetně obrázku.

Ovládání: kolečko = přiblížení, tažení prázdného místa (nástroj Vybrat) = posun, Delete = smazat vybraný prvek,
klávesy V / K / Z / M přepínají nástroje.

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
                "angleDeg": 315, "fovDeg": 90, "rangeM": 8.5 }]
}
```

## Předpoklady první verze

- Výchozí měřítko před kalibrací je 50 px = 1 m (v panelu označeno jako „nenastaveno“).
- Výchozí kamera: úhel záběru 90°, dosah 10 m, směr vpravo.
- Pracuje se s jedním projektem v prohlížeči; víc projektů = export/import JSON.
- PDF půdorysy zatím nejsou podporované (stačí převést na obrázek).
- Bez undo/redo.
