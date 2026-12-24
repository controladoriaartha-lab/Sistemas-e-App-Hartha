# Equalizador de Áudio (protótipo)

App web instalável (PWA) que:

- **Iguala o volume** das faixas MP3 entre si (medição LUFS no padrão ITU-R BS.1770, com ajuste para um volume alvo, padrão -14 LUFS).
- **Melhora a clareza** com passa-alta de 30 Hz, equalizador de 5 bandas, presets (Plano, Clareza, Graves, Voz), compressão suave e limitador de segurança.
- **Permite comparar** com o original (botão "Tratamento ligado").
- Funciona **no notebook e no celular**, instalado como app, e processa tudo **no próprio aparelho**.

## Como testar agora

O app precisa ser servido por `http://localhost` ou `https://`. Abra um terminal nesta pasta e rode:

```bash
python3 -m http.server 8000
```

Depois abra `http://localhost:8000` no Chrome ou Edge.

## Como instalar

**Notebook (Windows, Mac ou Linux):** no Chrome ou Edge, clique no ícone de instalação na barra de endereço (ou no botão "Instalar app" do topo da página).

**Android:** no Chrome, menu ⋮ › "Instalar app" ou "Adicionar à tela inicial".

**iPhone / iPad:** no Safari, Compartilhar › "Adicionar à Tela de Início". Observação: no iOS a instalação é só um atalho; o app abre em tela cheia.

Para usar no celular fora de casa, é preciso publicar a pasta em um endereço HTTPS (por exemplo, GitHub Pages, Netlify ou Vercel). Como é uma pasta com arquivos estáticos, não precisa de servidor.

## Estrutura

| Arquivo | Função |
| --- | --- |
| `index.html` | Interface |
| `styles.css` | Visual (responsivo, tema escuro) |
| `app.js` | Grafo de áudio (Web Audio API), reprodução, lista de faixas, instalação |
| `loudness.js` | Medição de sonoridade (K-weighting, blocos de 400 ms, gates) e pico |
| `manifest.webmanifest` | Dados de instalação do app |
| `sw.js` | Service worker: abre sem internet depois de instalado |
| `icons/icon.svg` | Ícone |

Cadeia de áudio: **ganho de normalização → passa-alta 30 Hz → EQ 5 bandas → compressor → limitador (-1 dBFS)**.

## Limites deste protótipo

- **Não recupera qualidade perdida.** Um MP3 de 128 kbps não ganha informação; o app deixa o som mais equilibrado e claro, mas não substitui um arquivo melhor.
- **Medição aproximada.** Segue o método do BS.1770, mas não é um medidor certificado. Serve para igualar faixas entre si, não para fins de masterização.
- **Arquivos longos.** A análise decodifica a faixa inteira na memória. Para faixas de 1 hora, a análise pode ser pesada em celulares antigos. Próximo passo: analisar em um Web Worker, por trecho.
- **Sem perfil por aparelho.** Os presets são genéricos. Fones, caixas e carro pedem ajustes diferentes.

## Próximos passos sugeridos

1. Validar com as suas faixas reais e ajustar o alvo de volume e os presets.
2. Análise em segundo plano (Web Worker) para faixas longas.
3. Exportar uma versão processada (WAV ou MP3) para copiar a faixa já igualada.
4. Se preferir um instalador `.exe`/`.dmg` para o notebook, empacotar com Electron ou Tauri a partir deste mesmo código.
