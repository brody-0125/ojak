// Runs before the page is drawn so that a dark page does not flash white.
const saved = localStorage.getItem('theme'), dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.dataset.theme = dark ? 'dark' : 'light';
if (localStorage.getItem('menu') === 'small') document.documentElement.dataset.menu = 'small';
