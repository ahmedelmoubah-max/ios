/* Small compatibility layer for standalone exercise pages. */
(function () {
  "use strict";
  const preferences = { settingsLanguage: "ar", translationLanguage: "ar" };
  window.addEventListener("message", function (event) {
    if (event.origin !== window.location.origin && window.location.protocol !== "file:") return;
    const data = event.data || {};
    if (data.type === "deutsch-a1-language-preferences") {
      preferences.settingsLanguage = String(data.settingsLanguage || "ar");
      preferences.translationLanguage = String(data.translationLanguage || "ar");
      document.documentElement.dataset.translationLanguage = preferences.translationLanguage;
    }
    if (data.type === "deutsch-a1-theme-preferences") {
      document.documentElement.dataset.theme = String(data.theme || "light");
    }
  });
  window.DeutschA1TestTheme = window.DeutschA1TestTheme || {
    getPreferences: () => ({ ...preferences })
  };
})();
