---
name: Ojak
colors:
  light:
    page: '#f0f1f7'
    card: '#ffffff'
    sunken: '#f0f1f7'
    border: '#dddee9'
    control-border: '#84859e'
    text: '#1e1e2e'
    muted: '#5a5b70'
    accent: '#4450c4'
    primary: '#4450c4'
    primary-hover: '#3641a6'
    primary-active: '#2b3487'
    on-primary: '#ffffff'
    event: '#8f4a00'
    graphql: '#a82a78'
    line: '#74758f'
    ok: '#1a6e3c'
    bad: '#b3261e'
    warn: '#7a5600'
  dark:
    page: '#14141d'
    card: '#1c1c28'
    sunken: '#262635'
    border: '#363648'
    control-border: '#75768f'
    text: '#e9e9f2'
    muted: '#a9aabf'
    accent: '#95a1f3'
    primary: '#5661d6'
    primary-hover: '#4a55c6'
    primary-active: '#3d47ab'
    on-primary: '#ffffff'
    event: '#e2984c'
    graphql: '#ee74b4'
    line: '#8384a0'
    ok: '#6fcf8f'
    bad: '#ff8f85'
    warn: '#e8c25a'
typography:
  sans: Asta Sans Variable
  body: 15px / 1.6
  h1: 1.5rem / 1.3
  h2: 1.2rem
  h3: 1rem
rounded:
  small: 4px
  control: 8px
  panel: 12px
  frame: 20px
  pill: 999px
motion: .15s cubic-bezier(0, 0, .2, 1)
---

# Ojak portal design

This file describes how the portal looks and why. The values live in `src/styles/tokens.css`, together with font sizes, corners and the shadow, and `test/theme.test.js` fails when the colors here and there differ or when a pair misses its contrast target. A Korean version is in [design.ko.md](design.ko.md).

## Overview

Developers use the portal to find an API or event, identify its consumers and connect a service. Keep tables and code legible on neutral surfaces. Use indigo for interactive and selected elements. Reserve other colors for status and data.

## Colors

Components use the names below through Tailwind classes such as `bg-card` and `text-muted`, never a color value. The default Tailwind colors and sizes are turned off, so a class for a name that is not in the file has no effect. Each name has a light and a dark value, chosen separately.

| Name | Use |
| --- | --- |
| `page`, `card`, `sunken` | The frame around the content (top bar and left menu), the surface that holds the content, menus and cards, and recessed surfaces (code, REST API cards). In the light theme `page` and `sunken` have the same value |
| `border` | Lines that only separate, such as those between rows. They carry no meaning, so they stay faint |
| `control-border` | Outline of inputs, selects and checkboxes, at least 3:1 against every surface |
| `text`, `muted` | Body text, and supporting text such as counts and column headings. `text` at 6% is the background of a button, at 10% when pointed at, at 15% when pressed |
| `accent` | Links in text, the current menu item, the selected card and the focus outline |
| `primary`, `primary-hover`, `primary-active`, `on-primary` | The one filled button of a form in its three states, the Provider tag, the subject of a small map, and the text on them |
| `line` | Relation lines on the maps |
| `event` | AsyncAPI events: card outline, name and verbs |
| `graphql` | GraphQL queries and mutations: card outline, name and lines |
| `ok`, `bad`, `warn` | Results: passed, failed, and waiting or needs attention |

Three rules keep the colors readable.

- Text reaches 4.5:1 on every surface it can sit on, including result badges with a tinted background. Control outlines and map lines reach 3:1.
- Color is never the only sign. Events have rounded cards and dashed lines, GraphQL has dash-dot lines and a label, results have words, and links are underlined in text.
- The colors of REST (`accent`), events and GraphQL stay apart for people who do not see red or green well. The OKLab difference in simulated protanopia and deuteranopia is at least 10 for every pair in both themes. Below 8, two marks are easily confused. In tritanopia, which is rarer, the difference drops to about 5, and the shapes and labels tell them apart. Recheck the numbers when you change one of the three.

## Typography

Asta Sans (SIL Open Font License 1.1) sets all text, in Korean and Latin. It is a variable font from the npm package `@fontsource-variable/asta-sans`, which splits it into small files, and the browser downloads only the ones a page needs. Until it arrives, the system font is shown.

Asta Sans joins two hyphens into one dash, so `--service` would look like `—service`. `body` turns ligatures off with `font-variant-ligatures: none`. Do not turn them on again.

Commands, paths, field names and specs use the monospace font of the system. Weights are 400 for text, 500 for names in lists, buttons, labels and badges, 600 for headings, and 700 for names on the map.

## Layout

- The top bar and the left menu form one frame in the `page` color, without a line between them. The content sits inside on a `card` surface with a 20px corner at the top left. On screens narrower than 64rem the content fills the width without the corner.
- The bar at the top (GNB) holds only what is the same on every screen: search across the portal, language and theme, and the account. The menu at the left (LNB) moves between screens. Group related screens under one parent. Place `Service list` and `Service map` under `Services`. Place `APIs` and `Events` under `Contracts`. The second level is always open, so that every screen is one press away, and the first-level item opens the first of its screens. It is 13rem wide and can be collapsed to its icons. On screens narrower than 64rem, the menu button in the top bar opens and closes it.
- Text pages are at most 68rem wide. Pages with a map use the full width.
- Space comes in steps of 4px, the Tailwind scale. Rows of a table have 8px above and below, so that a long list stays on the screen.
- In a narrow cell, the path of an API breaks before a `/` (`ui/ApiPath.astro`).
- Wide tables and code scroll inside their own frame. The page itself never scrolls sideways, down to a width of 320px.
- Inputs, selects and buttons are 32px high, so that they line up in a row. On touch screens they are 44px high and inputs use 16px text, which stops iOS from zooming in.
- A page starts with its title. The number of items is beside the title of a list, and the actions of a detail page are at the right of its title. Below the title of a detail page come one line of description and one line of facts such as the owner.
- Pages with several sections list them. From 80rem the list stays at the right and marks the section being read. On narrower screens it is under the title.

## Elevation

Surfaces are separated by color first, and by a 1px border where two surfaces have the same color. Only what floats has a shadow: menus, search suggestions and the buttons on top of the map.

## Motion

Background, border and text colors of controls change in 0.15 seconds. With `prefers-reduced-motion`, they change at once. The dots that move along the lines of the map follow their own setting on the map page.

## Components and states

| Component | Shape | Hover | Pressed |
| --- | --- | --- | --- |
| Filled button (submits a form) | 8px corners, `primary` with `on-primary` text | `primary-hover` | `primary-active` |
| Button (filters, links to other pages, clear) | 8px corners, `text` at 6% behind `text`, no outline. A button that opens a menu has a chevron | `text` at 10% | `text` at 15% |
| Quiet button (settings, account, copy, add a condition) | The same shape without a background, for toolbars and the end of a row. With only an icon it is `muted` and has a name for screen readers | `text` at 6% | `text` at 10% |
| Button on the map | `card` with a 1px `border` and the shadow, because it lies on top of the drawing | `sunken` | `border` |
| Item in the left menu | Icon and name, 8px corners, no outline | `text` at 6% | same as hover |
| Second-level item | Indented below the first level, with a 1px `border` at the left. Its icon shows only while the menu is collapsed, when the first-level item is hidden | `text` at 6% | same as hover |
| Current menu item | 12% `accent` background, `accent` text, weight 500. When the current screen is at the second level, the first-level item has the same text without the background | same | same |
| Input, select | 8px corners | none | none |
| Checkbox, radio | An 18px box in a row at least 28px high (22px and 44px on touch screens). The whole row can be pressed | none | none |
| Table | Lines between the rows, no frame around them. Column headings are `muted` at weight 500. A group has its name in a `sunken` row inside the same table, so that the columns line up across groups | Rows turn `text` at 4% | none |
| Panel, card that is a link | 12px corners, 1px `border`. The whole card can be pressed | The card turns `text` at 4% | none |
| Item in a list or in search results | The name in `text` at weight 500 on the first line, the path or description in `muted` text on the second. The owning service and the access condition are columns at the right. In a table narrower than 44rem they move below the name | The row turns `text` at 4%, and a name under the pointer is underlined | none |
| Drawer | A 24rem `card` surface at the right of the screen. From the top: type and state, name, path or description, two buttons of equal width (full page and map), a line, then labels and values | none | none |
| Profile image | A circle. Without an image, the first letter of the name on 12% `accent` | none | none |
| Badge | Pill without an outline, 12% of the result color behind text of that color. An ordinary state, such as an API that is ready to use, is plain `muted` text | none | none |
| Applied filter | A button with 12% `accent` behind the condition. Pressing it removes the filter | 20% `accent` | 25% `accent` |
| Command | Box with 12px corners and a 1px `border`, with a `Copy` button at the right | none | none |

Keyboard focus is a 2px solid `accent` outline with a 2px offset on every control. On the map it is a 4px ring in the `text` color, because a selected card already has an `accent` outline. While a form is being sent, its button keeps its color at 60% opacity and stays in the keyboard order.

A form has one filled button. Actions that only change what is shown, or that lead to another page, use the buttons without a fill of `primary`. In a high contrast mode that sets its own colors, every button shows an outline.

Filters look and work the same everywhere. The search field of a list or the map is 13 to 16rem wide and shares a row with the `Filters` button. The number of results is at the right end of that row. The label of a control is above or beside it. Only search boxes use a placeholder to identify the search scope. Give screen readers the same accessible name and keep the magnifier visible while typing. The choice applies at once, and every applied filter is listed under the row as a button that removes it. One more button clears them all. An example or a rule for an input is written below it, not as a placeholder, because a placeholder disappears when someone starts to type.

- Every page that filters has one `Filters` button (`components/filter/`). It opens rows of field, comparison and value. A row can be added or removed, and a group joins its rows with AND or OR. The first column shows "Where" in the first row and an AND or OR selector in the second. Subsequent rows display the selected word. A group counts as one row and lines up with the same column. Do not add a separate select or checkbox for one filter.
- In search and in the lists, each value shows how many results it would leave. A value that leaves none cannot be selected.
- When nothing matches, the page says why and offers the way back in the same place: each applied filter shows how many results return without it.
- The button shows how many filters are applied. The list of applied filters stays visible outside the menu, and a group is one item in it.
- The address keeps the filters as JSON (`lib/filter.js` of the platform), and the Back button undoes the last choice.
- Screen readers hear the number of results once, after a pause in typing (`client/announce.ts`), so that the announcement does not interrupt.

In the lists, selecting a name or an empty part of its row opens a summary in the drawer, so that several items can be compared without leaving the list. A row does not open while someone selects its text, and other links in the row keep working. On screens narrower than 64rem, or in a new tab, the link opens the page as usual. When the drawer opens, focus moves to its title. Esc closes it and returns focus to the link in the list. When a search word or a filter removes the item from the list, the drawer closes too.

Related services on a service page are lists, not a drawing (`relations/Dependencies.astro`). One list holds the services that use this service, the other holds the services it uses. Each service takes one line with its name and the number of APIs and events, and selecting the number shows their names. The relations of one service have only two directions, so lines between boxes would add nothing. The service map shows how several services connect. The pages of an API and an event have no drawing either. The service that provides it is under the title, and the services that use it are in a table with their fields.

The search box in the top bar finds services, APIs, GraphQL operations, events, teams, domains and the names of menus, grouped by type. On the search page the same box holds the words of that page, so that one screen never has two boxes for them.

## Accessibility

The portal meets WCAG 2.2 level AA. The rules below cover the criteria that are easy to break when a screen changes. `test/accessibility.test.js` checks the ones that show in the HTML, and `test/theme.test.js` checks contrast. Check the rest in a browser.

| Rule | WCAG 2.2 | Checked by |
| --- | --- | --- |
| Every control has a visible label or icon that stays while someone types, and a name for screen readers that contains the visible text | 1.3.1, 2.5.3, 3.3.2, 4.1.2 | Test |
| Headings do not skip a level. Table headings say whether they belong to a row or a column | 1.3.1, 2.4.6 | Test |
| The first link of a page goes to the content | 2.4.1 | Test |
| Text has 4.5:1 contrast, control outlines and map lines 3:1. Related cards on the map keep their contrast when others fade | 1.4.3, 1.4.11 | Test, browser |
| A page works at 320px wide, at 400% zoom and with wider text spacing. Only tables, code and the map scroll sideways | 1.4.10, 1.4.12 | Browser |
| Everything works with the keyboard. A box that scrolls can take focus (`data-scroll`) | 2.1.1 | Browser |
| Focus is visible and never hidden under a floating element | 2.4.7, 2.4.11 | Browser |
| Anything that can be dragged can also be moved with buttons | 2.5.7 | Browser |
| A target is at least 24px, or 44px on touch screens | 2.5.8 | Test for the tokens, browser |
| Choosing a value never loads another page. The language is chosen with buttons for this reason | 3.2.2 | Browser |
| Names and descriptions from specs carry their own language, so that a screen reader reads Korean text on an English page correctly | 3.1.2 | Browser |
| Results and errors that appear without a page load are in an element with `role="status"` | 4.1.3 | Browser |

## Service map

- A service is a `card` with 6px corners, a REST API is a square `sunken` card. An event is a round card in `event`, and a GraphQL operation is a square card in `graphql`.
- Lines are solid for REST, dashed for events and dash-dot for GraphQL.
- The Provider tag is filled and the Consumer tag is outlined, so they differ without color. Both sit next to the service they describe.
- Selecting or pointing at a card fades everything unrelated instead of adding a new color. Faded names keep enough contrast to read.
- Every action of the mouse has another way: arrow keys move the map, `+` and `-` zoom, and Shift with an arrow key or the arrow buttons move the selected card.
- Files saved from the map use the colors of the current theme. Saved images use a system font when Asta Sans is not installed.

## Do and don't

- Do use a color name from `tokens.css`. If none fits, first ask whether the element needs a color.
- Do check both themes after every change.
- Don't use `event`, `graphql` or a result color for decoration.
- Don't add gradients, illustrations or background images. They compete with the contracts people came to read.
- Don't use a second typeface for headings.

## Voice

The portal is in English and Korean, and the text of each language is in one file under `src/i18n/messages/`. Labels say what happens in few words, in sentence case in English: "Run test", "Copy link", "Reset all". Leave room for a label to grow in another language. Empty states say what is missing and where to add it.

## Prompt for coding agents

> Build this screen for the Ojak portal. Use only the color names in `portal/src/styles/tokens.css`. Put content on `card` surfaces with a 1px `border` and 12px corners, without shadows. Give the form one filled button in `primary` with 8px corners, and outline every other button. Set text in Asta Sans and code in the system monospace font. Put every label in the message files of all languages. Mark status with words as well as color, and keep the 2px `accent` focus outline. Put a visible label above every input, give each table heading a `scope`, and make targets at least 24px (44px on touch screens). Everything must work with the keyboard and meet WCAG 2.2 AA. Check light and dark themes and a 320px wide screen.
