# Portal code

[한국어](README.ko.md)

The portal uses Astro, TypeScript and Tailwind CSS. See [portal operations](../docs/portal.md#portal) for setup and [design guidelines](design.md) for colors, typography and components.

The screens are written with Astro, TypeScript and Tailwind CSS. The portal server (`platform/lib/portal-server.js`) calls `render()` in `src/server.ts` for each request and passes the data that `platform/lib/portal.js` made from the registry. Only the service map mounts React Flow. The rest of the portal uses browser APIs directly.

## Where things go

| Folder in `src/` | Contents | Does not contain |
| --- | --- | --- |
| `pages/` | One file per address. It picks the data and places components. `summary/` holds the summaries that the drawer loads | Calculations, styles used in several places |
| `layouts/` | The frame of every page | Content of one page |
| `components/` | Markup with Tailwind classes. `ui/` has general parts such as tables, panels and menus. The other folders follow the part of the portal: `site/` (top bar, left menu, drawer), `contract/`, `relations/`, `map/`, `search/`, `filter/`, `panels/` | Calculations, browser behavior |
| `lib/catalog/` | The data of the current request, how to select from it, and the address of each page | Text for people |
| `lib/views/` | Turns the data into what one screen shows | Markup |
| `lib/map/` | Calculations of the service map: which cards and lines, where they go, how the lines run | Markup, access to the page |
| `client/` | Behavior in the browser. It finds elements by `data-` attributes, not by Tailwind class | Text, colors |
| `i18n/` | Text of each language, and the choice of language | |
| `styles/` | `tokens.css` (values), `base.css` (elements without a class), `classes.ts` (classes used in several places), `map.css` (the drawing of the service map) | |

The code in `lib/` runs on the server, and `lib/map/` also runs in the browser and in the tests. So the files in `lib/map/` do not import Astro or use the page.

`@/` in an import means `src/`.

## Change something

### Add a page

1. Add a file under `src/pages/`. Its path is the address, and every address ends with `/`.
2. Take the translator with `const { t } = Astro.locals` and put the content inside `<Page title={...}>`. A list passes the number of its items as `count`, and a page with several sections passes them as `outline`. Buttons beside the title go in the `actions` slot, and the text below the title in `lead`.
3. If the page needs data in a new shape, write a function in `src/lib/views/` and call it from the page.
4. Add the address to `link` in `src/lib/catalog/links.ts` if other pages link to it.

### Add behavior in the browser

Write a file in `src/client/` and import it in a `<script>` of the component that has the markup. Give the elements it uses a `data-` attribute. Create elements with `make()` in `client/dom.ts`. It adds text as text, so names from specs cannot become HTML.

Some behavior is shared by every page. Add the attribute, and no code is needed.

| Attribute or component | What it does |
| --- | --- |
| `data-scroll` | Lets the keyboard reach a box while its content is wider or taller than the box |
| `<Menu>` | Closes on Esc or a click outside, and returns the focus |
| `<Command>` | Shows a command with a copy button. If the browser refuses to copy, it shows the text to copy by hand |

### Add an input or a table

Use the parts in `components/ui/`: `Field`, `Select`, `Check` and `Table`. They connect the label, the hint and the control, and `Table` requires a name that screen readers read. [design.md](design.md#accessibility) lists the accessibility rules.

### Add a filter to a page

1. Put `<FilterMenu fields={filterFields(t, ['team', 'domain'])} />` and `<Applied />` from `components/filter/` in the form. A list page uses `<ListFilter>`, which has both, and gives each `<tr>` a `data-item` from `filterItem()`.
2. In the script of the page, call `openFilter()` when the address opens and `storeFilter()` when `listen()` or `onClear()` reports a change (`client/filter/`). `client/list-filter.ts` is a short example.
3. For a new field, add it to `FIELDS` in `platform/lib/filter.js`, to `filterFields()` in `src/lib/views/filters.ts` and to `FilterCondition` in `openapi.yaml`.

### Add or change text

Text on the screen is in `src/i18n/messages/`, one file per language, grouped by screen.

- Use it with `t('group.name')`. A name that is not in `en.json` fails the type check.
- Put values in braces: `"revision {number}"` with `t('...', { number })`.
- For text that depends on a number, write one entry per plural form, and pass the number as `count`: `{ "one": "{count} result", "other": "{count} results" }`. Korean has only `other`.
- For a link, code or a time inside a sentence, write `<a>`, `<code>` or `<time>` in the text and show it with `<Text of="group.name" />`. Each language can then use its own word order.

Names and descriptions in specs are not translated. The server API (`/api/v1`) and `/llms.txt` stay in English.

### Add a language

Add one file to `src/i18n/messages/`, such as `ja.json`, with every entry of `en.json`. The language then appears in the `Settings` menu of the header. Kkachi, the authentication proxy, shows a few notices of its own during login, so add the same file name to `platform/kkachi/messages/`.

The portal uses the language chosen in `Settings` (the cookie `ojak-locale`), then the language of the browser, then English. It is not part of the address, so that one link works for readers of every language.

### Change a color or a size

Change the value in `src/styles/tokens.css`. `--color-card` is used as `bg-card`, `border-card` or `fill-card`, and `--text-small` as `text-small`. The dark theme has its own values in the same file. Colors are also listed in `design.md` and `design.ko.md`, so change them together.

The default colors, font sizes and corner sizes of Tailwind are turned off, so that every value comes from this file. Tailwind ignores a class it does not know without an error, and `test/theme.test.js` finds color and text classes that have no token.

The drawing of the service map uses selectors in `map.css` instead of Tailwind classes. Pointing at a card changes hundreds of lines and cards at once, and one class on the drawing is enough for that.

## Check

```sh
npm run check    # types and formatting
npm run format   # fix the formatting
npm run build
cd .. && npm test
```

| Test in `platform/test` | What it checks |
| --- | --- |
| `i18n.test.js` | Languages have the same entries, values and links. No unused entries, and no text written directly in a component |
| `theme.test.js` | Colors match `design.md`, have enough contrast, and are written only in `tokens.css` |
| `accessibility.test.js` | Labels, headings, tables, landmarks and links to other elements in every kind of page |
| `map.test.js` | What the service map draws, and where |
| `portal-server.test.js` | Pages, the API, languages and updates against a real registry |
| `safety.test.js` | Text from specs never becomes HTML |

Do not use `set:html`, `innerHTML` or inline scripts. The Content Security Policy in `layouts/Page.astro` allows only scripts served by the portal.

## Service map checks

The map uses the same filtered graph and Dagre coordinates for React Flow and image exports. The list below the map shows the visible relations, including their direction and count. Moving a card changes its position in the URL, not the catalog.

For a focused event view, use one `FlowCanvas.astro` on the page. Pass the event ID as `focus` with depth 1 to `choose` and draw the resulting placement with `serviceFlow`. Omit the drag handler for a fixed layout. Use the returned note instead of drawing a graph when there is no placement.

For a browser check, run the following commands from the repository root. The test serves a local commerce snapshot to Chromium without connecting to a registry. If Chromium is already installed, set `CHROMIUM_EXECUTABLE_PATH` to its executable and skip the installation step.

```sh
npm --prefix platform ci
cd platform/portal
npm ci
npm run build
npx playwright install chromium
node --test test/map-browser.mjs
```
