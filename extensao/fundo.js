// Clique no ícone da extensão: abre a tela de dados numa aba (a janelinha fechava ao clicar fora e perdia o que foi digitado).
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
