# VTT Pessoal

Mesa virtual (VTT) de uso pessoal, **100% estática**, feita para rodar no **GitHub Pages**: o navegador do mestre atua como servidor da sessão e os jogadores entram por um link, sem conta e sem servidor próprio. Agnóstico de sistema (D&D, Tormenta, Ordem Paranormal etc.), para 1 mestre e até 6 jogadores (+4 espectadores).

> Microfone do mestre **opcional** (desligado por padrão): voz com escolha de entrada (microfone virtual tipo VoiceMeeter/Voicemod incluído), em stream separada da rádio — cada jogador controla o volume. Não usa câmera. Efeitos de voz ficam nos apps externos: o VTT repassa o áudio puro.

## Funcionalidades (v1)

- **Cenas e mapas**: upload de PNG/JPG/WebP (até 4096px), grade quadrada com calibração por 2 pontos, marcadores de câmera ("Puxar todos"), pré-carga da próxima cena em segundo plano.
- **Tokens**: biblioteca com pastas, busca e numeração automática ("Goblin 1, 2, 3"), tamanho 0,5–3 células, donos por jogador, visibilidade (visível/oculto/linha de visão), visão, condições, auras, travas e **barras de monstro/NPC** (só o mestre vê, no painel do token selecionado, sem limite de 4).
- **Paredes, portas e janelas**: linha, poli-linha, retângulo e **arcos**; tipos parede/porta/porta secreta/janela/invisível; encaixe Livre/Grade/Grade+diagonais com ímã e trava de ângulo (15°/45°); **arrastar pontas** move todas as paredes ligadas (`Alt` solta só uma); bloqueio de movimento por **trajeto inteiro**; portas trancadas e aprovação opcional; visibilidade das paredes ao jogador configurável **por cena**.
- **Névoa de guerra**: manual (pincel/retângulo/polígono), automática por visão (polígonos calculados por raios) e mista; escopo compartilhado ou individual; o jogador vê só o que está na visão atual (mais o que o mestre revelar à mão); modo **"Ver como…"** com painel "Comparar com o enviado".
- **Tocha (token de luz)**: botão *Tocha* na aba Tokens, na barra de ferramentas (ícone de chama) ou no menu do mapa. A luz **ilumina a névoa para todos os jogadores** (névoa automática ou mista; compartilhada ou individual), é **cortada pelas paredes** e revela tokens dentro dela. Parâmetros: raio de luz plena, penumbra, cor da chama, **intensidade** (10–100%: brilho e quanto da névoa a luz limpa) e **oscilação do fogo** (0–100%: tremulação de chama, cada tocha com fase própria). Com a tocha selecionada, o painel inferior esquerdo tem **Acender/Apagar** e sliders de intensidade e oscilação **ao vivo**; também no menu do token. A tocha pode ficar oculta (continua iluminando). Em névoa 100% manual o brilho aparece, mas a névoa só muda com o pincel.
- **Transição suave luz → penumbra → névoa**: tanto o campo de visão dos tokens quanto a luz da tocha esmaecem em **queda radial suave** (cosseno) em vez de degraus: plena até o raio, depois some gradualmente ao longo da penumbra (sem penumbra, nos últimos ~30% do raio, até 0,9 célula). A intensidade da tocha entra no próprio gradiente e as paredes continuam cortando com borda nítida. Custo desprezível (uma passada para toda a visão e outra para todas as tochas). Desligar *bordas suaves* na névoa da cena mantém o visual antigo, com bordas nítidas.
- **Emissor de som**: token tipo *Emissor de som* (botão na aba Tokens, na barra ou no menu do mapa) — **sempre oculto para os jogadores**, só serve para tocar sons com o áudio direcional. Cada som (até 4) pode ser **automático**: começa sozinho ao abrir a mesa/ativar a cena/colocar o token; com *loop* fica constante; sem loop toca uma vez ou **repete a cada N–M segundos** (sorteado). Ligar/desligar o emissor pelo painel do token selecionado ou pelo menu (parar à mão um som automático o mantém parado até desligar/ligar o emissor). Sons sem "automático" continuam manuais (1–4).
- **Mesa de som (QoL)**: **Silêncio total** (botão no player ou Shift+0): some com tudo em ~0,6 s — música pausada, efeitos/ambiente/sons de token parados — e o volume volta ao normal. **Filtro** (sem acento/caixa) nas músicas e nos efeitos (aparece com listas grandes). **Reordenar faixas** com ▲/▼ (a que toca continua marcada). **Volume por efeito** (chip 10–140%, salvo na campanha) e **atalhos Shift+1…9** para os 9 primeiros efeitos (badge ⇧n no cartão).
- **Controle de áudio dos tokens**: o cartão *Sons de token* lista todos os tokens com som da cena: tocar/parar cada som, **volume ao vivo por som** (sem reiniciar), interruptor ligar/desligar dos emissores, clique no nome para selecionar e ir até o token, **volume geral dos sons de token** (salvo na campanha) e **silenciar tudo** (os loops continuam, só mudos). *Correção*: o campo "vol%" do som agora vale também para os jogadores (antes só afetava o monitor do mestre).
- **Dados**: **o resultado aparece para o jogador mesmo com a ficha aberta** (cartão por cima da ficha com total, **dado mais alto e mais baixo** e todos os dados); o histórico e o popup (agora acima dos painéis) também mostram *alto/baixo* para mestre e jogadores quando a rolagem tem 2+ dados. Parser completo (`d20`, `2d6+3`, `4d6kh3`, `4d6dl1`, `d%`, `d6!`, `2d20kh1`…), rótulos, macros por jogador, visibilidade pública/privada ao mestre/secreta/pessoal, histórico com exportação, destaque de 20/1 natural.
- **Microfone do mestre (voz)**: painel de áudio → cartão **Microfone** — ligue quando quiser; a voz vai numa stream própria (Opus 48 kbps, separada da rádio) e cada jogador ajusta o volume na aba de áudio deles (“Voz do mestre”). **Escolha de entrada** (dispositivo) depois da permissão — com VoiceMeeter, selecione “VoiceMeeter Output”; com Voicemod (ou qualquer app de efeitos), escolha o microfone virtual dele: o áudio já processado chega pronto e é repassado puro, sem efeitos no VTT. Deixe os filtros do navegador (eco/ruído/AGC) desligados para áudio já processado. Ganho 0–200% com medidor, mudo, **“Segurar para falar”** (PTT) e monitor local (“ouvir a si mesmo”). Tudo também no painel em janela separada. Preferências salvas por navegador.
- **Sons ambiente (aleatórios)**: cartão **Ambiente** do painel de áudio — crie grupos de efeitos que tocam sozinhos, cada um com **intervalo sorteado entre um mínimo e um máximo em segundos** (p.ex. trovões a cada 40–60 s: tocou um, o próximo vem depois de um número sorteado nesse intervalo), **volume sorteado entre um mínimo e um máximo em %** (p.ex. 70–100%: cada tocar soa mais perto ou mais longe — nunca o mesmo nível duas vezes) e **modo de escolha**: *Sem repetir* (sorteia evitando o último), *Aleatório* ou *Sequência* — vários sons de trovão no grupo deixam a tempestade variada. Vários grupos independentes (tempestade + criaturas, cada um com seu intervalo), ligue/pause pelo switch, tudo transmitido junto pela rádio e espelhado no painel em janela separada. Grupos salvos na campanha (carregam desligados).
- **Rádio do mestre**: painel de áudio em cartões colapsáveis (Tocando agora com progresso, Músicas, Efeitos, Ambiente, Mixagem, Microfone, Transmissão, Sons de token) — arquivos locais com playlist/crossfade, **volume por faixa (10–140%)**, **mixagem com mudo por canal e medidor VU por barramento**, captura de aba (Chrome/Edge), efeitos curtos em soundboard, medidor de nível, Opus 96 ou 48 kbps por jogador, arrastar-e-soltar arquivos no painel e **painel desacoplável em janela separada** (ver abaixo). Na sala sem broker, rádio e voz agora também transmitem (mídia sinalizada pelo próprio canal de dados).
- **Painel de áudio em janela separada**: o botão **“Janela separada”** no topo do painel de Áudio abre o painel completo numa janela/aba própria — ideal para segundo monitor. A janela é um controle remoto: o áudio continua tocando na janela da mesa, e tudo (tocar/pausar, faixas, efeitos, mixagem, transmissão, sons de token, adicionar arquivos por arraste) sincroniza nos dois sentidos em tempo real, com selo de conexão e aviso se a janela da mesa fechar. Jogadores também podem desacoplar o próprio painel (volume da rádio e sons de token).
- **Sons de token espaciais**: até 4 por token + tipo "Fonte de som"; distância, abafamento por paredes (isolamento em dB + passa-baixa), contorno por portas abertas (até 2) e direção (pode seguir a rotação do token ouvinte, por cena); 3D (HRTF)/Estéreo/Mono; painel de audibilidade; o jogador só recebe o resultado (nunca a posição do emissor).
- **Barras de recurso**: até 4 por jogador, cores (livre + 8 prontas), presets Vida/Mana/Sanidade, ajuste rápido (−5/−1/+1/+5 ou `-7`, `+3`, `=12`), visibilidade e ordem por barra, "permitir passar do máximo", ícone do jogador.
- **Ficha de personagem (Ordem Paranormal)**: `ficha/index.html` é uma ficha standalone — funciona sozinha no navegador, com salvamento local, **Exportar/Importar JSON** e tema claro/escuro. No VTT ela se integra: o jogador tem o botão **“Minha ficha”** na barra inferior (a mesma ficha embutida num painel, com botão *Guia própria* para abrir standalone); mexeu em **PV/PD na ficha → as barras do jogador atualizam sozinhas para todos**; clicar no dado de uma **perícia rola atributo + perícia no chat de dados** da mesa; o painel abre em novo aparelho com a ficha guardada pelo mestre. O mestre vê e edita a ficha de cada jogador (**clique no jogador → Importar ficha… / Ver ficha…**) e pode **importar um JSON da ficha para um token** (menu do token → *Importar ficha…* cria as barras PV/PD no token). Acima de 64 KB o retrato (base64) não sincroniza — fica no navegador de quem preencheu.
- **Sessão**: checklist "Testar conexão" (caminho VPN/internet, latência, mapa, áudio e sons recebidos), detecção de queda e reconexão automática, espectadores (até 4), reações rápidas, notas pessoais locais, relógio de sessão (entra no autosave) e intervalo com contagem regressiva e horário de volta, desfazer/refazer (50 passos por cena, inclui névoa, anotações e gabaritos fixados), travas de mapa/paredes/tokens.
- **Persistência**: autosave em IndexedDB, backup automático a cada 30 min (opcional), exportar/importar campanha como `.vtt.zip` (JSON + imagens + sons).
- **Radmin VPN** e **sinalização manual** (sala sem broker) como reserva.

## Publicar no GitHub Pages

1. Crie um repositório público (ex.: `vtt`) e envie o conteúdo desta pasta para a branch `main` (pode ser na raiz ou em `/docs`).
2. Em *Settings → Pages*, escolha a branch `main` e a pasta (raiz ou `/docs`).
3. Pronto: `https://seu-usuario.github.io/vtt/`. Cada `git push` atualiza em ~1 minuto.

O mestre abre `https://seu-usuario.github.io/vtt/#/host`, cria a sala e envia aos jogadores o link `…/#/join/<id>` (e opcionalmente o de espectador `…/#/watch/<id>`).

## Como usar (resumo)

**Mestre** (computador ou tablet; não celular):
1. `#/host` → nomeie a mesa, escolha continuar/nova/importar campanha, configure Radmin (opcional) → **Criar sala** → **Abrir mesa**.
2. Aba **Cenas**: envie o mapa, ajuste a grade (botão *Grade…*, calibre com 2 pontos se preciso).
3. Aba **Tokens**: monte a biblioteca com pastas e arraste tokens para o mapa.
4. Ferramenta **Parede** para desenhar paredes/portas (troque o tipo e o modo de desenho na barra que aparece abaixo da toolbar). Clique no ícone da porta para abrir/fechar. Arraste as pontas para ajustar; `Alt` arrasta só a parede clicada.
5. Ferramenta **Névoa**: pincel/retângulo/polígono, revelar ou cobrir; escolha o modo e o escopo por cena.
6. Aba **Áudio**: carregue músicas e efeitos (botão *+* ou arrastando os arquivos para o painel), regule a mixagem e ligue a transmissão. Quer o painel em outro monitor? Clique em **“Janela separada”** no topo do painel.
7. Aba **Conexão**: confira o checklist de cada jogador antes de começar; **Intervalo** e relógio ficam na barra inferior.

**Jogador** (celular, tablet ou computador): abra o link, digite o nome, **Entrar na mesa** (isso também libera o áudio). Arraste seu token, role dados, use régua/gabaritos, reações e notas. Toque longo no vazio = ping; no token = menu.

**Atalhos do mestre**: `Ctrl+Z`/`Ctrl+Shift+Z` desfazer/refazer · `Alt` arrastando = sem encaixe na grade · `Shift` desenhando parede = alterna encaixe livre/grade · `V` = Ver como… · `Esc` sai · `L` trava a seleção · `1–4` tocam os sons do token selecionado, `0` param · `Alt+1…9` vão aos marcadores de câmera · `G` alterna origem vértice/centro (régua e gabaritos) · espaço/botão do meio arrasta o mapa.

No toque (tablet/celular), a ferramenta de paredes/névoa/gabaritos mostra uma **lupa** durante o arraste, para o dedo não cobrir o ponto.

## Modo Radmin VPN

O Radmin VPN cria uma rede virtual entre PCs Windows (endereços tipicamente `26.x.x.x`). O VTT usa essa rede como caminho direto para os dados da sessão, sem depender de NAT. O modo é **aditivo**: jogadores de celular/tablet continuam entrando pela internet normalmente.

**Ativar**: ao criar a sala, informe o **IP Radmin do mestre** (mostrado no app Radmin). O app injeta esse IP como candidato ICE na oferta WebRTC (contornando os nomes `.local`/mDNS que o navegador usa). Marque **"Somente VPN"** apenas se todos os jogadores estiverem na VPN.

**Configuração do Windows (importante)**:
- Libere o navegador no **Firewall do Windows Defender** para **entrada UDP** (o painel do Radmin costuma vir como "rede pública", que bloqueia entrada):
  1. *Firewall & proteção de rede → Permitir um aplicativo pelo firewall* → encontre o Chrome/Edge/Firefox e marque **Privado** e **Público**.
  2. Se preferir liberar por porta: *Regras de entrada → Nova regra → Porta → UDP* e libere a faixa usada pelo WebRTC (32768–61000).
- No app Radmin, confira que todos aparecem **online na mesma rede** e que o **ping responde**.
- Se o teste falhar, desligue o campo IP Radmin e use só a internet (STUN) — o painel *Testar conexão* mostra o caminho de cada jogador (VPN ou internet).

**Limitações**: a sinalização (broker do PeerJS) ainda precisa de internet mesmo no modo Radmin; só os dados da sessão passam pela VPN. Sem TURN, algumas redes (CGNAT, firewall corporativo) podem impedir a conexão P2P.

## Sala sem broker (sinalização manual)

Se o broker público do PeerJS cair: ao criar a sala, marque **"Sala sem broker"**. Na mesa, aba **Conexão → Gerar código**: o app gera um código (oferta WebRTC) para você enviar ao jogador por qualquer chat; ele cola na tela de entrada ("Tenho um código do mestre"), recebe um código de resposta e devolve a você. Um código por jogador; reconexão também é manual. Nesse modo a rádio via PeerJS não é transmitida (os sons de token continuam, pois vão pela própria conexão de dados).

## Estrutura

```
vtt/
├── index.html          # entrada (mestre e jogador, rota por hash)
├── audio.html          # painel de áudio em janela separada (pop-out)
├── ficha/index.html     # ficha de personagem Ordem Paranormal (standalone + embutida no VTT)
├── manifest.webmanifest
├── sw.js               # service worker (abrir offline)
├── icons/              # ícones do PWA
├── css/style.css
├── js/                 # módulos ES, sem build
│   ├── main.js · net.js · state.js · render.js · input.js · ui.js
│   ├── tokens.js · resources.js · initiative.js · undo.js · clock.js
│   ├── session.js · templates.js · handouts.js · walls.js · fog.js
│   ├── dice.js · audio.js · spatial.js · storage.js
│   ├── rbus.js · audiobridge.js · audio-remote.js · audio-pop.js  # ponte do painel desacoplado
│   ├── ficha.js       # painel da ficha embutida + sincronização (sheet.sync/sheet.get)
│   ├── icons.js       # ~89 ícones SVG (DOM e canvas)
│   └── util.js        # helpers compartilhados (acréscimo à spec)
├── vendor/             # peerjs.min.js, jszip.min.js (copiados, sem CDN)
└── README.md
```

## Observações e limites conhecidos

- O mapa completo chega ao navegador do jogador (a névoa só esconde visualmente); aceito para mesa entre amigos — não abra o DevTools se não quiser spoilers.
- A banda de upload do mestre limita a mesa: áudio 96 kbps/jogador (≈0,6 Mbps com 6), imagens com pré-carga de baixa prioridade e variante reduzida (≤2048px) para celulares.
- Se o mestre fechar a aba, a sessão cai; ao reabrir a mesma sala, os jogadores reconectam sozinhos. (O painel de áudio em janela separada avisa quando a janela da mesa fecha; reabra a mesa e clique em “Janela separada” de novo — a mesma janela do painel é reaproveitada.)
- Dados de sites podem ser apagados pelo navegador após dias sem uso (Safari/iOS): exporte o `.vtt.zip` com frequência — o botão fica no menu do mestre e há lembrete ao zerar o relógio.
- A validação do modo Radmin (injeção de candidato ICE) deve ser testada com 2 PCs na mesma rede antes de depender dela na sessão.

## Testes

`node tests/run.mjs` roda testes rápidos (dados, som espacial e ponte do painel desacoplado) sem navegador.

`node tests/sim/run.mjs` roda a simulação host + jogadores + espectador (workers com rede falsa e Web Audio simulado; `LAT=120` muda a latência).

`node tests/browser/audio-pop.mjs` abre o painel em janela real, toca/mixa por ela e testa a desconexão (requer `npm i puppeteer-core @sparticuz/chromium`).

`node tests/browser/ficha-sync.mjs` abre a ficha embutida num navegador real: o jogador edita PV e as barras aparecem no mestre, a perícia rola no chat de dados, o mestre vê/edita a ficha do jogador e o navegador vazio puxa a ficha guardada (mesmas dependências).

`node tests/torch-emissor-dados.mjs` testa tocha (luz/paredes/payload), emissor automático, alto/baixo dos dados e a abertura de campanhas `.vtt.zip` antigas (inclui o exemplo). `node tests/browser/fog-suave.mjs` (~20 s) mede a queda da névoa ao longo de um raio (sem degraus; nítida com bordas suaves desligadas). `node tests/browser/audio-qol.mjs` (~1 min) cobre a mesa de som, o controle dos sons de token e o arrasto da biblioteca. `node tests/browser/torch-emissor-dados.mjs` faz o mesmo em navegador real (pixels da névoa do jogador, intensidade, oscilação, slider ao vivo, diálogos, som chegando ao jogador, cartão de dados na ficha, ida e volta do `.vtt.zip`); leva ~3 min.

**Compatibilidade**: os campos novos são opcionais (`token.type: 'torch'` + `token.torch`, `token.emitOn`, `sound.auto`, `sound.repeat`); campanhas `.vtt.zip` criadas antes abrem sem alteração e as exportadas agora continuam abrindo em versões antigas (a tocha lá vira um token comum, sem luz).

## Grade, alinhamento e névoa (revisão)

- **Grade** (`js/grid.js`): uma só regra de encaixe para tokens, paredes, régua, gabaritos e névoa. Token de tamanho ímpar encaixa no *centro* da célula; par, no *vértice*; menor que 1, em meia célula (Alt desliga).
- **Alinhar grade ao mapa**: Painel de grade → "Alinhar no mapa" (arraste o mapa; Alt+roda ou +/− muda a célula; setas ajustam 1 px, Shift 10; Enter conclui) ou "Detectar automaticamente" (procura a repetição das linhas no mapa e entra no ajuste fino).
- **Névoa**: bordas suaves; sem memória de área explorada; *visão com luz plena + penumbra* (campo "Penumbra" do token); "cobrir" apaga o que foi revelado; uma pincelada é uma operação só; pincel, células inteiras, retângulo (arrastar ou 2 cliques) e polígono (clique no 1º vértice, Enter ou duplo clique fecha); encaixe na grade opcional.
- **Interface**: dock de ferramentas flutuante à esquerda, barra de opções no topo, painel lateral recolhível em trilho de ícones (lembra o estado) e barra inferior; no celular o painel vira gaveta inferior. **Toda a interface usa ícones vetoriais SVG de traço fino** (`js/icons.js`, ~88 ícones estilo Lucide) — ferramentas, abas, botões de lista, menus de contexto, toasts e reações; no canvas, selos de condição, cadeado, portas e fonte de som também são desenhados como ícones vetoriais (campanhas antigas com emoji continuam funcionando).


## Mesa de teste
`exemplos/mesa-de-teste.vtt.zip`: campanha pronta (2 cenas, mapa com portas/porta secreta/porta em arco, 10 tokens, músicas, efeitos, sons ambiente e sons nos tokens, handout, iniciativa e jogadores Ana e Bruno). No lobby, use **Importar .vtt.zip**; quando o jogador entrar, vincule o aparelho à Ana ou ao Bruno (ícone de corrente na lista de jogadores).
