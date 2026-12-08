try {
  const english = localStorage.getItem('sitecheck:language:v1') === 'en'
  document.documentElement.lang = english ? 'en' : 'ja'
  document.title = 'PikaSite — ' + (english ? 'Evidence-led site intelligence' : 'データセンター用地の一次評価')
} catch { /* Keep the initial Japanese title. */ }
