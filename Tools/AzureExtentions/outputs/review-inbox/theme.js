"use strict";
// Light/dark theme. Follows the system until the user picks one with the header toggle.
// Loaded without defer so the theme is set before the page paints (no flash).
(() => {
  const root = document.documentElement, key = "reviewDesk.theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  const apply = theme => { root.dataset.theme = theme; };
  apply(localStorage.getItem(key) || (system.matches ? "dark" : "light"));
  system.addEventListener("change",event => { if (!localStorage.getItem(key)) apply(event.matches ? "dark" : "light"); });
  addEventListener("DOMContentLoaded",() => {
    const button = document.getElementById("themeToggle");
    if (!button) return;
    const label = () => {
      const dark = root.dataset.theme === "dark";
      button.textContent = dark ? "☀" : "☾";
      button.title = dark ? "Switch to light mode" : "Switch to dark mode";
      button.setAttribute("aria-label",button.title);
    };
    label();
    button.onclick = () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      localStorage.setItem(key,next); apply(next); label();
    };
  });
})();
