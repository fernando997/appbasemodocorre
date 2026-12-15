/*!
 * mc-moto v1.6.1 — Desenho clicável das motos para a Triagem de Retorno (Portal da Base)
 * Modo Corre · Fase 1 (2D) — CG 160 Start 2025 com fotos da frota; demais modelos em desenho esquemático provisório
 *
 * Uso:
 *   <script src="/caminho-no-portal/mc-moto/v1/mc-moto.js"></script>
 *   <mc-moto placa="ABC1D23" base="Cuiabá" modelo="start160-2025"></mc-moto>
 *
 * Atributos: id-triagem | placa | base | modelo  (enviados pelo portal) | km-anterior (opcional)
 *            motivo-reprovacao (faixa de aviso na edição de triagem reprovada)
 *            modo | zona | somente-leitura | apenas-clique | cor-registro | url-arquivos
 * Início:    KM atual obrigatório antes de liberar a triagem
 * Etapas:    1 · Avarias externas (desenho clicável)  ·  2 · Checklist (25 itens)
 * Pendência: triagem iniciada fica salva no aparelho (com fotos); outra placa fica bloqueada até concluir
 * Eventos:   pronto | triagem-iniciada | triagem-retomada | triagem-pendente | peca-clicada | zona-alterada
 *            avaria-registrada | avaria-removida | checklist-alterado | triagem-concluida | triagem-descartada
 *            edicao-iniciada
 *            (CustomEvent, detail = dados)
 * Métodos:   marcar(codigo, cor) | desmarcar(codigo) | limparMarcacoes()
 *            destacar(codigo) | irParaZona(zona) | listarPecas() | marcacoes()
 *            registros() | carregarRegistros(lista) | removerRegistro(id) | limparRegistros()
 *            checklist() | carregarChecklist(respostas) | triagem() | carregarTriagem(t)
 *            concluir() | finalizarTriagem() | descartarTriagem() | etapa('avarias' | 'checklist')
 *            editarTriagem(t)  (abre triagem salva para edição: AGUARDANDO APROVAÇÃO / AGUARDANDO EDIÇÃO)
 *            McMoto.rascunhoAtual()  (estático: triagem pendente neste aparelho)
 *
 * Cada toque numa peça abre o painel de registro: foto e observação são obrigatórias.
 * A foto é tirada SOMENTE pela câmera (sem anexar arquivo da galeria).
 * O registro emitido traz a foto como Blob (JPEG, até 1600 px) em `foto` e uma URL local em `fotoUrl`.
 */
(() => {
  const VERSAO = '1.6.2';

  const MODELOS = {
    'fan160-2024': 'CG 160 Fan 2024',
    'fan160-2025': 'CG 160 Fan 2025',
    'start160-2025': 'CG 160 Start 2025'
  };

  const ZONAS = {
    frente: 'Frente',
    guidao: 'Guidão e comandos',
    esquerda: 'Lado esquerdo',
    direita: 'Lado direito',
    traseira: 'Traseira',
    rodas: 'Rodas e pneus',
    centro: 'Tanque e banco'
  };

  const VISTAS = [
    ['esquerda', 'Esquerda'],
    ['direita', 'Direita'],
    ['frente', 'Frente'],
    ['traseira', 'Traseira'],
    ['superior', 'Superior']
  ];

  const ZONA_VISTA = { frente: 'frente', guidao: 'superior', esquerda: 'esquerda', direita: 'direita', traseira: 'traseira', rodas: 'esquerda', centro: 'superior' };
  const VISTA_ZONA = { esquerda: 'esquerda', direita: 'direita', frente: 'frente', traseira: 'traseira', superior: 'guidao' };

  // ---------- checklist (etapa 2) ----------
  // [codigo, item, grupo, opções, resposta normal]
  const OPC_BAS = ['OK', 'TROCAR', 'FALTA'], OPC_SN = ['SIM', 'NAO'];
  const CHECKLIST = [
    ['FILTRO_AR', 'Filtro de ar', 'basicos', OPC_BAS, 'OK'],
    ['CONDUTOR_FILTRO_AR', 'Condutor do filtro de ar', 'basicos', OPC_BAS, 'OK'],
    ['PLACA', 'Placa', 'basicos', OPC_BAS, 'OK'],
    ['FREIO_COMBINADO', 'Sistema de freio combinado', 'basicos', OPC_BAS, 'OK'],
    ['MODULO', 'Módulo', 'basicos', OPC_BAS, 'OK'],
    ['BATERIA', 'Bateria', 'basicos', OPC_BAS, 'OK'],
    ['HASTE_TRAVA_BATERIA', 'Haste de trava da bateria', 'basicos', OPC_BAS, 'OK'],
    ['CHAVE', 'Chave', 'basicos', OPC_BAS, 'OK'],
    ['ADESIVOS', 'Adesivos', 'basicos', OPC_BAS, 'OK'],
    ['MOTOR_LIGA', 'Motor liga', 'mecanica', OPC_SN, 'SIM'],
    ['MOTOR_BARULHO', 'Motor com barulho', 'mecanica', OPC_SN, 'NAO'],
    ['VAZAMENTO_OLEO_MOTOR', 'Vazamento de óleo no motor', 'mecanica', OPC_SN, 'NAO'],
    ['FREIO_BARULHO', 'Freio com barulho', 'mecanica', OPC_SN, 'NAO'],
    ['FREANDO_BEM', 'Está freando bem', 'mecanica', OPC_SN, 'SIM'],
    ['FREIO_DURO', 'Freio duro', 'mecanica', OPC_SN, 'NAO'],
    ['BENGALA_VAZAMENTO', 'Bengala com vazamento', 'mecanica', OPC_SN, 'NAO'],
    ['BENGALA_EMPENADA', 'Bengala empenada', 'mecanica', OPC_SN, 'NAO'],
    ['CHASSI_EMPENADO', 'Chassi empenado', 'mecanica', OPC_SN, 'NAO'],
    ['ACELERADOR_DURO', 'Acelerador duro', 'mecanica', OPC_SN, 'NAO'],
    ['NAO_ACELERA', 'Não acelera', 'mecanica', OPC_SN, 'NAO'],
    ['EMBREAGEM_DURA', 'Embreagem dura', 'mecanica', OPC_SN, 'NAO'],
    ['EMBREAGEM_PATINANDO', 'Embreagem patinando', 'mecanica', OPC_SN, 'NAO'],
    ['RODA_DIANT_TORTA', 'Roda dianteira torta ou quebrada', 'mecanica', OPC_SN, 'NAO'],
    ['RODA_TRAS_TORTA', 'Roda traseira torta ou quebrada', 'mecanica', OPC_SN, 'NAO'],
    ['RELACAO_ESTICADOR', 'Relação com menos de 50% do esticador', 'mecanica', OPC_SN, 'NAO']
  ];
  const GRUPOS_CK = { basicos: 'Itens básicos', mecanica: 'Mecânica e funcionamento' };
  const ROT_OPC = { OK: 'OK', TROCAR: 'Trocar', FALTA: 'Falta', SIM: 'Sim', NAO: 'Não' };
  const CK = Object.fromEntries(CHECKLIST.map(([codigo, item, grupo, opcoes, normal]) => [codigo, { codigo, item, grupo, opcoes, normal }]));

  // [codigo, nome, zona, lado]  — lado: E (esquerdo), D (direito), C (central)
  const CATALOGO = [
    ['FAROL', 'Farol', 'frente', 'C'],
    ['SETA_DE', 'Seta dianteira esquerda', 'frente', 'E'],
    ['SETA_DD', 'Seta dianteira direita', 'frente', 'D'],
    ['CAR_DIANT', 'Carenagem dianteira (do farol)', 'frente', 'C'],
    ['PARALAMA_DIANT', 'Paralama dianteiro', 'frente', 'C'],
    ['GUIDAO', 'Guidão', 'guidao', 'C'],
    ['RETRO_E', 'Retrovisor esquerdo', 'guidao', 'E'],
    ['RETRO_D', 'Retrovisor direito', 'guidao', 'D'],
    ['MANETE_FREIO', 'Manete de freio', 'guidao', 'D'],
    ['MANETE_EMBR', 'Manete de embreagem', 'guidao', 'E'],
    ['ACELERADOR', 'Acelerador (manopla)', 'guidao', 'D'],
    ['BOTOES_E', 'Botões do punho esquerdo', 'guidao', 'E'],
    ['BOTOES_D', 'Botões do punho direito', 'guidao', 'D'],
    ['IGNICAO', 'Miolo de ignição', 'guidao', 'C'],
    ['PAINEL', 'Painel digital', 'guidao', 'C'],
    ['MACARRAO', 'Macarrão', 'guidao', 'C'],
    ['TANQUE', 'Tanque', 'centro', 'C'],
    ['BANCO', 'Banco', 'centro', 'C'],
    ['ABA_TANQUE_E', 'Aba do tanque esquerda', 'esquerda', 'E'],
    ['ABA_TANQUE_D', 'Aba do tanque direita', 'direita', 'D'],
    ['CAR_LAT_E', 'Tampa lateral esquerda (sob o banco)', 'esquerda', 'E'],
    ['CAR_LAT_D', 'Tampa lateral direita (sob o banco)', 'direita', 'D'],
    ['TAMPA_MOTOR_E', 'Tampa lateral do motor esquerda', 'esquerda', 'E'],
    ['TAMPA_MOTOR_D', 'Tampa lateral do motor direita', 'direita', 'D'],
    ['PESINHO', 'Pesinho (descanso lateral)', 'esquerda', 'E'],
    ['ESTRIBO_E', 'Estribo esquerdo (suporte da pedaleira traseira)', 'esquerda', 'E'],
    ['ESTRIBO_D', 'Estribo direito (suporte da pedaleira traseira)', 'direita', 'D'],
    ['PEDAL_MARCHA', 'Pedal de marcha', 'esquerda', 'E'],
    ['PEDAL_FREIO', 'Pedal de freio', 'direita', 'D'],
    ['PED_DIANT_E', 'Pedaleira dianteira esquerda', 'esquerda', 'E'],
    ['PED_DIANT_D', 'Pedaleira dianteira direita', 'direita', 'D'],
    ['PED_TRAS_E', 'Pedaleira traseira esquerda', 'esquerda', 'E'],
    ['PED_TRAS_D', 'Pedaleira traseira direita', 'direita', 'D'],
    ['ESCAPE', 'Cano de escape', 'direita', 'D'],
    ['PROT_ESCAPE', 'Protetor de escape', 'direita', 'D'],
    ['LANTERNA', 'Lanterna traseira', 'traseira', 'C'],
    ['SETA_TE', 'Seta traseira esquerda', 'traseira', 'E'],
    ['SETA_TD', 'Seta traseira direita', 'traseira', 'D'],
    ['CAR_TRAS_E', 'Carenagem traseira esquerda', 'traseira', 'E'],
    ['CAR_TRAS_D', 'Carenagem traseira direita', 'traseira', 'D'],
    ['RABETA', 'Rabeta', 'traseira', 'C'],
    ['PARABARRO', 'Para-barro', 'traseira', 'C'],
    ['SUPORTE_PLACA', 'Suporte de placa', 'traseira', 'C'],
    ['ALCA_TRAS_E', 'Alça traseira esquerda', 'traseira', 'E'],
    ['ALCA_TRAS_D', 'Alça traseira direita', 'traseira', 'D'],
    ['RODA_DIANT', 'Roda dianteira', 'rodas', 'C'],
    ['RODA_TRAS', 'Roda traseira', 'rodas', 'C'],
    ['PNEU_DIANT', 'Pneu dianteiro', 'rodas', 'C'],
    ['PNEU_TRAS', 'Pneu traseiro', 'rodas', 'C']
  ];
  const CAT = Object.fromEntries(CATALOGO.map(([codigo, nome, zona, lado]) => [codigo, { codigo, nome, zona, lado }]));

  // ---------- desenho (SVG esquemático, viewBox 0 0 800 480) ----------
  const P = (c, inner) => `<g class="p" data-c="${c}" tabindex="0" role="button" aria-label="${CAT[c].nome}">${inner}</g>`;
  const N = inner => `<g class="n">${inner}</g>`;
  const f = d => `<path class="f" d="${d}"/>`;
  const s = (d, w) => `<path class="s" stroke-width="${w}" d="${d}"/>`;
  const r = (x, y, w, h, rx) => `<rect class="f" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
  const e = (cx, cy, rx, ry) => `<ellipse class="f" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>`;
  const MX = inner => `<g transform="translate(800 0) scale(-1 1)">${inner}</g>`;
  const MY = inner => `<g transform="translate(0 480) scale(1 -1)">${inner}</g>`;
  const PM = (a, b, inner) => P(a, inner) + MX(P(b, inner));
  const PV = (a, b, inner) => P(a, inner) + MY(P(b, inner));

  const roda = (cx, c) => P(c,
    `<circle class="f" cx="${cx}" cy="360" r="70"/><circle class="f" cx="${cx}" cy="360" r="14"/>` +
    [0, 72, 144, 216, 288].map(a => {
      const t = a * Math.PI / 180;
      return s(`M${(cx + 14 * Math.cos(t)).toFixed(1)} ${(360 + 14 * Math.sin(t)).toFixed(1)}L${(cx + 66 * Math.cos(t)).toFixed(1)} ${(360 + 66 * Math.sin(t)).toFixed(1)}`, 4);
    }).join(''));
  const pneu = (cx, c) => P(c,
    `<path class="f" fill-rule="evenodd" d="M${cx - 94} 360a94 94 0 1 0 188 0a94 94 0 1 0 -188 0ZM${cx - 72} 360a72 72 0 1 1 144 0a72 72 0 1 1 -144 0Z"/>`);

  function lateral(dir) {
    const L = dir ? 'D' : 'E';
    const grip = r(224, 136, 20, 12, 5);
    const out =
      N(s('M612 360L470 322', 9) + s('M560 214L600 330', 8) + s('M262 196L330 214L470 214L560 226', 7)) +
      roda(170, 'RODA_DIANT') + pneu(170, 'PNEU_DIANT') + roda(620, 'RODA_TRAS') + pneu(620, 'PNEU_TRAS') +
      N(s('M170 360L236 176', 12) + r(300, 246, 140, 96, 16)) +
      P('TAMPA_MOTOR_' + L, e(352, 298, 34, 30)) +
      P('TANQUE', f('M270 170Q300 144 384 152L440 180L432 210L296 212Z')) +
      P('BANCO', f('M430 182Q520 168 646 176L654 190Q540 200 440 210Z')) +
      P('ABA_TANQUE_' + L, f('M296 198L376 190L412 214L392 246L316 240Z')) +
      P('PARALAMA_DIANT', f('M86 330Q170 186 258 312L248 322Q170 206 98 340Z')) +
      P('PARABARRO', f('M660 206Q714 232 716 292L704 294Q700 244 652 218Z')) +
      (dir ? P('ESCAPE', s('M330 292Q336 356 476 354', 11) + f('M470 340L640 314L650 336L478 368Z')) +
             P('PROT_ESCAPE', f('M506 336L592 322L596 336L510 350Z')) : '') +
      P('CAR_DIANT', f('M206 150L252 138L266 196L224 222Q200 196 206 150Z')) +
      P('FAROL', e(208, 182, 12, 24)) +
      P('SETA_D' + L, f('M236 208h-30a6 6 0 0 0 0 12h30Z')) +
      P('MACARRAO', s('M272 140Q306 170 318 216', 5)) +
      P('PAINEL', r(262, 146, 26, 14, 4)) +
      P('GUIDAO', s('M240 142Q266 130 300 134', 9)) +
      (dir ? P('ACELERADOR', grip) : N(grip)) +
      P('BOTOES_' + L, r(246, 124, 14, 12, 3)) +
      P(dir ? 'MANETE_FREIO' : 'MANETE_EMBR', s('M248 146Q228 156 212 150', 5)) +
      P('RETRO_' + L, s('M262 132L248 90', 4) + e(244, 80, 18, 10)) +
      P('CAR_LAT_' + L, f('M440 210L538 204L556 240L472 262Q448 242 440 210Z')) +
      P('CAR_TRAS_' + L, f('M546 194L684 172L702 186L604 216L560 218Z')) +
      P('ALCA_TRAS_' + L, s('M566 182Q620 164 680 164', 7)) +
      P('RABETA', f('M684 172L730 164L738 180L702 188Z')) +
      P('LANTERNA', f('M730 164L746 162L750 180L738 182Z')) +
      P('SUPORTE_PLACA', f('M708 188L726 190L742 262L718 266Z')) +
      P('SETA_T' + L, f('M724 212h22a6 6 0 0 1 0 12h-22Z')) +
      P(dir ? 'PEDAL_FREIO' : 'PEDAL_MARCHA', s('M372 332L336 324L330 312', 6)) +
      P('PED_DIANT_' + L, r(370, 340, 36, 10, 4)) +
      P('ESTRIBO_' + L, f('M470 262L520 250L528 316L506 318Z')) + P('PED_TRAS_' + L, r(488, 314, 30, 9, 4)) +
      (dir ? '' : P('PESINHO', s('M420 352L394 430', 7) + s('M384 432L406 432', 7)));
    return dir ? MX(out) : out;
  }

  function frente() {
    return N(r(340, 290, 120, 90, 14) + s('M376 300L382 196', 10) + s('M424 300L418 196', 10)) +
      P('ESCAPE', r(304, 320, 30, 90, 12)) + P('PROT_ESCAPE', r(296, 330, 8, 64, 3)) +
      PM('TAMPA_MOTOR_D', 'TAMPA_MOTOR_E', r(338, 300, 22, 60, 9)) +
      PM('ABA_TANQUE_D', 'ABA_TANQUE_E', f('M326 238L352 234L352 298L320 288Z')) +
      P('PNEU_DIANT', r(376, 286, 48, 186, 24)) +
      P('RODA_DIANT', r(392, 350, 16, 60, 6)) +
      P('PARALAMA_DIANT', f('M362 300Q400 262 438 300L430 312Q400 284 370 312Z')) +
      PM('PED_DIANT_D', 'PED_DIANT_E', r(296, 392, 50, 12, 5)) +
      P('CAR_DIANT', f('M346 150Q400 128 454 150L448 236Q400 252 352 236Z')) +
      P('FAROL', e(400, 194, 32, 28)) +
      PM('SETA_DD', 'SETA_DE', f('M348 204h-36a7 7 0 0 0 0 14h36Z')) +
      P('MACARRAO', s('M372 132Q350 152 362 172', 5)) +
      P('GUIDAO', s('M246 132Q400 108 554 132', 9)) +
      P('ACELERADOR', r(218, 125, 30, 14, 6)) + N(r(552, 125, 30, 14, 6)) +
      PM('BOTOES_D', 'BOTOES_E', r(250, 118, 20, 20, 4)) +
      PM('MANETE_FREIO', 'MANETE_EMBR', s('M268 142Q240 160 212 154', 5)) +
      PM('RETRO_D', 'RETRO_E', s('M292 124L254 62', 5) + e(244, 54, 28, 16));
  }

  function traseira() {
    return P('BANCO', f('M332 142Q400 120 468 142L458 172L342 172Z')) + N(s('M330 190L352 300', 9) + s('M470 190L448 300', 9) + r(350, 270, 100, 70, 12)) +
      P('ESCAPE', r(470, 300, 40, 80, 14)) + P('PROT_ESCAPE', r(508, 306, 10, 64, 3)) +
      P('PNEU_TRAS', r(370, 280, 60, 192, 28)) +
      P('RODA_TRAS', r(390, 350, 20, 60, 6)) +
      PM('ESTRIBO_E', 'ESTRIBO_D', f('M300 250L336 244L334 300L306 300Z')) +
      PM('PED_TRAS_E', 'PED_TRAS_D', r(262, 300, 52, 11, 5)) +
      P('PARABARRO', f('M382 236L418 236L414 304L386 304Z')) +
      P('SUPORTE_PLACA', r(364, 242, 72, 44, 5)) +
      PM('CAR_TRAS_E', 'CAR_TRAS_D', f('M302 164L360 172L366 234L314 222Z')) +
      P('RABETA', f('M360 172L440 172L432 236L368 236Z')) +
      P('LANTERNA', r(372, 182, 56, 22, 7)) +
      PM('SETA_TE', 'SETA_TD', f('M364 250h-36a7 7 0 0 0 0 14h36Z')) +
      PM('ALCA_TRAS_E', 'ALCA_TRAS_D', s('M298 154Q330 138 362 150', 8)) +
      P('PAINEL', r(370, 112, 60, 20, 5)) +
      PM('RETRO_E', 'RETRO_D', s('M300 122L262 64', 5) + e(252, 56, 28, 16));
  }

  function superior() {
    const grip = r(252, 98, 18, 30, 6);
    return P('PNEU_DIANT', r(56, 228, 196, 24, 12)) +
      P('PNEU_TRAS', r(560, 226, 200, 28, 14)) +
      P('TANQUE', e(380, 240, 72, 44)) + P('BANCO', r(450, 212, 170, 56, 26)) +
      PV('ABA_TANQUE_D', 'ABA_TANQUE_E', f('M324 200L424 204L418 214L330 214Z')) +
      P('PARALAMA_DIANT', r(96, 222, 128, 36, 18)) +
      P('ESCAPE', f('M360 168L646 178L646 196L360 186Z')) +
      P('PROT_ESCAPE', r(560, 168, 70, 12, 4)) +
      PV('PED_DIANT_D', 'PED_DIANT_E', r(384, 140, 16, 40, 5)) +
      PV('ESTRIBO_D', 'ESTRIBO_E', r(508, 176, 34, 14, 4)) +
      PV('PED_TRAS_D', 'PED_TRAS_E', r(520, 142, 14, 34, 5)) +
      P('PEDAL_FREIO', s('M392 184L356 160', 6)) +
      P('PEDAL_MARCHA', s('M392 296L356 320', 6)) +
      P('PESINHO', s('M450 286L430 330', 7)) +
      PV('CAR_LAT_D', 'CAR_LAT_E', f('M450 198L560 202L560 214L450 212Z')) +
      PV('CAR_TRAS_D', 'CAR_TRAS_E', f('M614 206L700 214L700 226L614 222Z')) +
      PV('ALCA_TRAS_D', 'ALCA_TRAS_E', s('M608 196Q654 186 696 200', 7)) +
      P('RABETA', f('M690 214L756 224L756 256L690 266Z')) +
      P('LANTERNA', r(754, 226, 14, 28, 4)) +
      P('SUPORTE_PLACA', r(770, 230, 20, 20, 3)) +
      PV('SETA_TD', 'SETA_TE', f('M732 216v-24a5 5 0 0 1 10 0v24Z')) +
      P('CAR_DIANT', f('M206 212L252 204L260 276L206 268Z')) +
      P('FAROL', e(204, 240, 9, 22)) +
      P('PAINEL', r(236, 214, 20, 52, 4)) +
      PV('SETA_DD', 'SETA_DE', f('M226 210v-26a5 5 0 0 1 10 0v26Z')) +
      P('MACARRAO', s('M272 222Q300 200 330 210', 5)) +
      P('IGNICAO', `<circle class="f" cx="298" cy="240" r="12"/>`) +
      P('GUIDAO', s('M262 116Q282 240 262 364', 9)) +
      P('ACELERADOR', grip) + MY(N(grip)) +
      PV('BOTOES_D', 'BOTOES_E', r(254, 132, 22, 18, 4)) +
      PV('MANETE_FREIO', 'MANETE_EMBR', s('M258 152Q228 132 232 104', 5)) +
      PV('RETRO_D', 'RETRO_E', s('M270 160L304 98', 5) + e(310, 86, 24, 11));
  }

  const DESENHO = { esquerda: lateral(false), direita: lateral(true), frente: frente(), traseira: traseira(), superior: superior() };
  const codigosDe = obj => Object.fromEntries(Object.entries(obj).map(([v, x]) =>
    [v, new Set(typeof x === 'string' ? [...x.matchAll(/data-c="([A-Z_]+)"/g)].map(m => m[1]) : x.map(z => z[0]))]));

  // ---------- modelos com fotos da frota ----------
  const FOTOS = { 'start160-2025': {"pasta":"start160-2025","vistas":[["esquerda","Esquerda"],["direita","Direita"],["frente","Frente"],["traseira","Traseira"],["guidao","Guidão"],["superior","De cima"]],"zonaVista":{"frente":"frente","guidao":"guidao","esquerda":"esquerda","direita":"direita","traseira":"traseira","rodas":"esquerda","centro":"superior"},"dims":{"esquerda":[1200,854],"direita":[1200,758],"frente":[628,1200],"traseira":[608,1200],"guidao":[1146,1010],"superior":[1200,754]},"zonas":{"esquerda":[["PNEU_DIANT",[["a",180,595,165,130,125,98]]],["RODA_DIANT",[["e",180,595,122,96]]],["PNEU_TRAS",[["a",905,628,178,148,140,115]]],["RODA_TRAS",[["e",905,628,138,113]]],["PARALAMA_DIANT",[["p","40,500 100,465 180,452 260,465 320,500 355,560 355,615 335,615 310,545 260,490 180,478 100,490 45,512"]]],["PARABARRO",[["p","900,470 1000,455 1080,470 1075,500 990,490 910,500"]]],["TANQUE",[["p","350,270 420,250 510,258 560,280 605,345 660,445 620,470 560,470 450,450 380,440 330,435 240,420 225,405 250,375 300,330 340,300"]]],["ABA_TANQUE_E",[["p","215,420 330,437 450,452 560,472 560,520 480,502 400,496 330,472 260,445 215,445"]]],["CAR_LAT_E",[["p","560,472 660,470 700,480 745,500 740,560 690,590 600,595 580,560 560,520"]]],["BANCO",[["p","605,345 660,325 820,315 900,305 1050,300 1140,318 1160,340 1130,360 1060,370 960,395 880,420 760,455 670,470 640,420"]]],["CAR_TRAS_E",[["p","760,455 900,418 1000,398 1100,383 1135,373 1150,400 1060,420 960,450 860,470 770,482"]]],["ALCA_TRAS_E",[["p","980,380 1130,338 1142,352 990,400"]]],["RABETA",[["p","1100,405 1175,410 1180,445 1100,445"]]],["SUPORTE_PLACA",[["p","1090,445 1150,452 1185,560 1160,572 1100,482"]]],["SETA_TE",[["p","1118,455 1182,455 1182,490 1118,490"]]],["TAMPA_MOTOR_E",[["p","440,595 500,580 530,610 530,660 480,670 445,645"]]],["ESTRIBO_E",[["p","590,590 790,580 780,625 700,640 640,660 600,665 590,630"]]],["PED_TRAS_E",[["p","748,598 778,603 778,672 750,670"]]],["PED_DIANT_E",[["p","538,688 578,688 580,732 540,734"]]],["PEDAL_MARCHA",[["p","468,678 560,663 566,682 478,702"]]],["PESINHO",[["p","562,735 592,735 582,832 542,838 556,780"]]],["CAR_DIANT",[["p","150,210 240,195 275,250 250,330 225,405 160,405 150,350 150,280"]]],["FAROL",[["p","133,350 158,345 163,400 140,398"]]],["SETA_DE",[["p","128,300 205,298 208,338 133,345"]]],["PAINEL",[["p","188,198 250,198 256,268 195,272"]]],["MACARRAO",[["p","335,180 385,175 390,230 345,240"]]],["GUIDAO",[["p","280,170 370,150 380,175 330,200 300,230 285,215"]]],["ACELERADOR",[["p","363,150 447,153 447,177 363,180"]]],["BOTOES_E",[["p","280,200 330,200 330,245 280,245"]]],["MANETE_EMBR",[["p","240,250 275,245 240,322 213,322"]]],["RETRO_E",[["p","228,55 265,50 292,95 298,215 282,215 270,150 235,140 223,95"]]],["RETRO_D",[["p","388,16 432,16 430,74 396,77 362,152 348,150 384,80"]]]],"direita":[["PNEU_DIANT",[["a",1015,570,170,170,130,130]]],["RODA_DIANT",[["e",1015,572,128,128]]],["PNEU_TRAS",[["a",272,535,168,160,128,122]]],["RODA_TRAS",[["e",272,535,126,120]]],["PARALAMA_DIANT",[["p","835,520 870,450 940,410 1030,400 1100,410 1140,440 1110,452 1040,428 960,440 900,480 870,540 860,590 838,590"]]],["PARABARRO",[["p","200,355 290,345 380,355 380,375 290,367 210,382"]]],["TANQUE",[["p","590,205 700,182 780,190 820,215 840,270 920,330 945,345 880,340 780,335 700,332 600,355 560,345 560,300 570,250"]]],["ABA_TANQUE_D",[["p","600,357 700,337 800,337 945,350 900,372 850,400 800,420 700,377 620,382"]]],["CAR_LAT_D",[["p","400,385 430,360 560,350 600,360 650,382 690,410 640,480 580,490 520,480 470,470 420,440"]]],["BANCO",[["p","130,205 250,215 330,225 400,255 480,280 540,262 565,270 560,345 500,355 430,345 360,330 280,300 200,280 140,255"]]],["CAR_TRAS_D",[["p","60,292 140,262 250,302 330,337 400,360 400,382 330,377 250,347 150,322 100,312"]]],["RABETA",[["p","60,205 130,205 140,245 70,250"]]],["ALCA_TRAS_D",[["p","80,212 140,215 250,255 250,275 140,240 85,230"]]],["SUPORTE_PLACA",[["p","25,335 100,322 140,332 80,440 45,440 15,420"]]],["SETA_TD",[["p","36,308 112,303 114,338 38,342"]]],["ESCAPE",[["p","105,470 170,455 300,480 470,590 500,620 470,642 400,622 300,602 180,562 115,522"],["p","760,455 800,470 805,540 780,600 700,642 590,647 600,627 690,617 760,560 780,500"]]],["PROT_ESCAPE",[["p","168,460 300,492 440,582 458,610 420,614 300,580 190,540"]]],["TAMPA_MOTOR_D",[["p","570,495 640,480 700,495 720,550 700,590 630,600 580,580 565,540"]]],["ESTRIBO_D",[["p","350,510 390,482 470,505 560,510 575,520 560,560 520,570 470,540 400,525"]]],["PED_TRAS_D",[["p","330,468 362,468 377,515 345,525"]]],["PED_DIANT_D",[["p","590,610 632,610 634,642 592,642"]]],["PEDAL_FREIO",[["p","600,645 700,642 702,662 600,664"]]],["CAR_DIANT",[["p","905,180 960,145 995,185 1025,250 1020,320 985,340 940,320 925,260"]]],["FAROL",[["p","1003,252 1028,257 1024,322 1000,327"]]],["SETA_DD",[["p","955,200 1037,200 1037,228 958,228"]]],["MACARRAO",[["p","895,105 935,110 935,200 905,200"]]],["GUIDAO",[["p","800,130 840,150 870,200 850,215 820,165 795,148"]]],["MANETE_FREIO",[["p","840,100 887,100 887,150 840,150"]]],["BOTOES_D",[["p","755,116 797,116 802,160 758,160"]]],["ACELERADOR",[["p","713,136 762,133 765,162 716,160"]]],["RETRO_E",[["p","876,45 897,45 897,110 880,110"]]],["RETRO_D",[["p","722,20 770,15 775,55 798,95 800,135 788,135 785,95 765,68 725,66"]]]],"frente":[["PNEU_DIANT",[["p","250,900 345,900 345,1150 320,1185 270,1185 248,1150"]]],["PARALAMA_DIANT",[["p","245,640 355,640 365,720 355,900 300,910 245,900 240,720"]]],["BANCO",[["p","250,135 370,135 380,215 250,215"]]],["ALCA_TRAS_D",[["p","225,130 270,138 245,188 230,180"]]],["ALCA_TRAS_E",[["p","362,130 410,138 402,190 385,185"]]],["TANQUE",[["p","250,218 380,218 392,252 245,256"]]],["ABA_TANQUE_D",[["p","135,260 205,255 210,520 170,520 135,480"]]],["ABA_TANQUE_E",[["p","420,265 460,275 468,500 405,530 415,400"]]],["CAR_DIANT",[["p","210,255 300,240 415,255 420,330 410,395 340,432 300,437 260,432 215,395 205,330"]]],["FAROL",[["p","222,392 300,438 410,397 395,500 360,550 300,565 245,550 225,500"]]],["SETA_DD",[["p","60,320 150,322 185,335 185,370 150,372 65,362"]]],["SETA_DE",[["p","430,345 475,345 557,355 557,387 480,390 430,377"]]],["PED_DIANT_D",[["p","158,533 217,533 217,557 158,557"]]],["PED_DIANT_E",[["p","383,548 442,548 442,574 383,574"]]],["PEDAL_FREIO",[["p","178,580 212,577 214,602 178,602"]]],["PEDAL_MARCHA",[["p","395,600 420,603 432,657 405,662"]]],["MACARRAO",[["p","165,205 195,210 215,275 200,280"]]],["GUIDAO",[["p","185,175 230,200 215,270 200,265 205,210 180,190"],["p","400,200 430,180 460,185 420,215 410,265 395,265"]]],["ACELERADOR",[["p","13,153 102,153 102,182 13,187"]]],["BOTOES_D",[["p","100,148 152,148 152,215 110,220"]]],["MANETE_FREIO",[["p","58,185 130,177 135,196 63,202"],["p","152,143 197,143 197,168 152,168"]]],["BOTOES_E",[["p","453,163 507,163 507,217 458,217"]]],["MANETE_EMBR",[["p","500,215 560,240 612,255 607,274 550,257 500,232"]]]],"traseira":[["PNEU_TRAS",[["p","240,1022 340,1022 338,1150 300,1180 260,1175 240,1140"]]],["TANQUE",[["p","180,300 430,300 425,440 400,440 370,415 320,405 260,405 220,425 190,440"]]],["BANCO",[["p","150,442 240,415 365,415 460,450 450,500 150,500"]]],["RABETA",[["p","150,500 450,500 430,600 175,600"]]],["LANTERNA",[["p","180,548 345,548 345,595 180,595"]]],["CAR_TRAS_E",[["p","95,540 150,512 180,532 170,597 130,592"]]],["CAR_TRAS_D",[["p","430,512 490,537 450,592 420,592 415,532"]]],["ALCA_TRAS_E",[["p","60,486 152,483 152,512 70,507"]]],["ALCA_TRAS_D",[["p","378,476 500,476 495,502 385,502"]]],["SUPORTE_PLACA",[["p","180,602 400,602 395,700 380,800 180,800 165,700"],["p","150,802 396,802 396,1020 150,1020"]]],["SETA_TE",[["p","30,690 130,690 152,705 152,727 110,747 35,732"]]],["SETA_TD",[["p","400,690 470,685 517,700 517,732 470,747 400,732"]]],["ESCAPE",[["p","400,765 470,760 520,800 545,860 530,925 470,937 420,900 400,850"]]],["GUIDAO",[["p","215,215 255,210 260,260 220,262"],["p","335,215 375,200 380,250 345,262"]]],["PAINEL",[["p","252,208 342,208 342,272 252,272"]]],["BOTOES_E",[["p","175,205 215,205 215,252 180,252"]]],["BOTOES_D",[["p","375,170 430,170 430,220 380,222"]]],["ACELERADOR",[["p","430,183 527,186 527,214 430,214"]]],["MANETE_EMBR",[["p","163,272 250,265 252,290 168,297"]]],["MANETE_FREIO",[["p","368,255 442,250 442,277 370,280"]]],["RETRO_E",[["p","18,70 85,65 115,100 97,132 40,127 16,95"],["p","100,110 190,150 202,202 186,206 175,162 95,127"]]],["RETRO_D",[["p","498,25 582,18 592,75 540,92 493,77"],["p","420,120 495,80 502,96 432,132 432,190 414,190"]]]],"guidao":[["TANQUE",[["p","340,380 400,370 480,400 500,380 650,375 700,380 745,375 800,500 760,700 745,850 770,1008 370,1008 380,850 340,500"]]],["BANCO",[["p","450,830 700,830 722,1008 428,1008"]]],["PAINEL",[["p","458,160 648,155 655,250 605,262 505,262 455,240"]]],["IGNICAO",[["p","528,263 587,263 587,307 528,307"]]],["MACARRAO",[["p","610,195 700,195 700,230 640,245"]]],["GUIDAO",[["p","375,245 460,250 500,300 470,320 440,290 380,282"],["p","640,240 720,225 790,230 790,260 720,255 660,270"]]],["MANETE_EMBR",[["p","178,295 310,263 316,281 195,312"]]],["BOTOES_E",[["p","300,255 395,250 395,310 370,332 320,332 300,300"]]],["MANETE_FREIO",[["p","790,220 937,236 937,252 800,242"],["p","705,178 790,178 790,215 705,215"]]],["BOTOES_D",[["p","740,230 820,230 825,292 775,300 745,270"]]],["ACELERADOR",[["p","820,240 972,270 970,306 820,287"]]],["RETRO_E",[["p","0,75 120,62 197,110 192,165 120,187 20,172 0,140"],["p","195,118 350,165 380,225 362,232 340,182 195,140"]]],["RETRO_D",[["p","935,60 1000,25 1095,30 1127,60 1100,100 1000,137 945,127 930,95"],["p","800,140 905,95 913,112 806,157 792,202 774,202"]]]],"superior":[["TANQUE",[["p","290,325 380,300 450,340 530,380 545,400 530,480 540,560 500,560 350,575 260,560 230,540 265,480 270,430 280,380"]]],["ABA_TANQUE_D",[["p","292,325 380,302 442,332 400,347 330,347"]]],["ABA_TANQUE_E",[["p","240,542 350,575 500,562 540,562 545,577 400,602 280,582"]]],["PAINEL",[["p","100,345 180,345 186,470 104,470"]]],["BANCO",[["p","530,390 640,375 760,360 830,330 1050,355 1165,420 1170,520 1100,545 900,570 800,590 700,575 600,550 530,520"]]],["RABETA",[["p","1150,410 1182,450 1182,530 1155,537"]]],["SUPORTE_PLACA",[["p","1150,540 1200,540 1200,612 1150,612"]]],["CAR_TRAS_E",[["p","800,592 950,572 960,632 850,647 800,622"]]],["ALCA_TRAS_D",[["p","910,330 960,310 1097,370 1087,392 1050,382 960,352 920,357"]]],["ALCA_TRAS_E",[["p","950,572 1110,547 1117,567 980,642 955,622"]]],["SETA_TD",[["p","1100,355 1142,350 1152,397 1110,402"]]],["SETA_TE",[["p","1100,600 1147,595 1152,672 1110,677"]]],["PED_TRAS_E",[["p","726,598 764,598 762,677 730,677"]]],["PED_DIANT_E",[["p","573,593 614,593 607,652 576,652"]]],["PESINHO",[["p","618,590 642,590 647,657 618,657"]]],["IGNICAO",[["p","193,398 237,398 237,442 193,442"]]],["GUIDAO",[["p","165,250 215,240 240,290 230,345 200,345 175,300"],["p","165,452 230,442 225,505 165,505"]]],["BOTOES_D",[["p","200,233 262,233 267,277 205,282"]]],["ACELERADOR",[["p","248,175 290,153 307,170 267,232 243,222"]]],["MANETE_FREIO",[["p","223,230 250,168 264,174 240,237"]]],["BOTOES_E",[["p","138,508 217,503 222,552 150,562"]]],["MANETE_EMBR",[["p","148,562 170,562 167,657 148,660"]]],["RETRO_D",[["p","150,25 200,15 232,60 217,122 165,127 150,90"],["p","165,125 181,125 183,225 202,240 192,252 167,232"]]],["RETRO_E",[["p","0,610 50,595 87,620 82,692 40,722 0,712"],["p","58,590 140,503 152,515 77,602"]]]]}},
    'fan160-2025': {"pasta":"fan160-2025","vistas":[["esquerda","Esquerda"],["direita","Direita"],["frente","Frente"],["traseira","Traseira"],["guidao","Guidão"],["superior","De cima"]],"zonaVista":{"frente":"frente","guidao":"guidao","esquerda":"esquerda","direita":"direita","traseira":"traseira","rodas":"esquerda","centro":"superior"},"dims":{"esquerda":[1200,854],"direita":[1200,758],"frente":[628,1201],"traseira":[608,1199],"guidao":[1146,1009],"superior":[1200,754]},"zonas":{"esquerda":[["PNEU_DIANT",[["a",180,655,175,158,135,128]]],["RODA_DIANT",[["e",180,655,133,126]]],["PNEU_TRAS",[["a",944,631,181,185,142,150]]],["RODA_TRAS",[["e",944,631,140,148]]],["PARABARRO",[["p","880,420 960,408 1000,395 1060,372 1065,385 1000,412 932,432 922,451 895,448"]]],["PARALAMA_DIANT",[["p","42,503 80,465 150,445 235,437 240,480 265,490 300,505 335,545 360,600 362,643 350,640 325,575 285,522 240,515 232,492 205,545 190,500 100,498"]]],["TANQUE",[["p","370,312 420,255 480,230 550,227 600,255 650,312 655,350 700,418 640,428 600,450 545,440 440,428 465,385 555,270 400,312"]]],["ABA_TANQUE_E",[["p","280,448 320,350 400,312 555,270 465,385 440,428 400,485 370,490 345,455"]]],["CAR_LAT_E",[["p","545,458 600,450 640,428 805,420 810,460 750,535 700,575 640,550 625,520 580,505 550,490"]]],["CAR_TRAS_E",[["p","800,418 870,398 945,352 1040,302 1105,285 1155,272 1150,290 1110,330 1040,365 960,408 900,420 860,430"]]],["BANCO",[["p","652,312 700,332 760,330 820,310 870,278 960,268 1080,255 1097,275 1095,292 1040,300 940,350 870,395 800,415 705,418 655,350"]]],["ALCA_TRAS_E",[["p","1000,335 1040,310 1120,278 1128,295 1040,345 1005,345"]]],["LANTERNA",[["p","1113,328 1138,285 1157,278 1146,310 1122,335"]]],["RABETA",[["p","1085,346 1165,358 1165,385 1095,378"]]],["SUPORTE_PLACA",[["p","1070,385 1110,380 1145,402 1192,512 1165,525 1145,520 1095,460"]]],["SETA_TE",[["p","1110,375 1145,372 1153,390 1140,408 1113,402"]]],["TAMPA_MOTOR_E",[["p","465,590 510,560 550,545 575,570 570,630 530,655 490,645 465,620"]]],["ESTRIBO_E",[["p","622,552 720,570 810,560 845,525 855,540 830,600 740,610 650,670 632,665 635,610"]]],["PED_TRAS_E",[["p","800,595 833,530 853,526 852,555 825,602"]]],["PED_DIANT_E",[["p","588,648 612,648 616,698 590,698"]]],["PEDAL_MARCHA",[["p","506,663 590,643 597,656 522,682 506,680"]]],["PESINHO",[["p","612,700 634,700 617,790 632,812 585,826 586,814 602,790"]]],["CAR_DIANT",[["p","175,285 190,240 250,178 300,228 330,235 300,295 230,375 185,383 200,345 215,285"]]],["FAROL",[["p","167,310 180,288 215,284 206,330 190,377 171,365"]]],["SETA_DE",[["p","254,262 275,252 302,262 302,290 268,296"]]],["MACARRAO",[["p","303,220 312,180 335,150 350,155 335,185 318,225"]]],["GUIDAO",[["p","340,205 362,165 388,165 382,195 362,215 347,262 328,262"]]],["BOTOES_E",[["p","412,168 438,158 452,172 452,210 425,212 412,195"]]],["MANETE_EMBR",[["p","358,190 415,192 432,215 430,230 416,228 405,205 360,205"]]],["RETRO_E",[["p","432,65 445,42 500,38 508,50 508,85 480,106 440,95"],["p","410,150 408,130 432,92 444,98 419,140 419,168 403,168"]]],["RETRO_D",[["p","336,62 345,32 362,28 371,45 368,85 350,92 338,82"],["p","346,88 357,90 366,155 350,155"]]]],"direita":[["PNEU_DIANT",[["a",1017,598,182,160,143,128]]],["RODA_DIANT",[["e",1017,598,141,126]]],["PNEU_TRAS",[["a",232,569,180,188,142,150]]],["RODA_TRAS",[["e",232,569,140,148]]],["PARABARRO",[["p","150,335 210,340 290,372 326,374 320,392 290,397 280,383 205,353"]]],["PARALAMA_DIANT",[["p","822,587 828,530 860,460 920,415 980,388 1060,383 1130,410 1162,440 1145,447 1040,440 1005,495 985,440 960,480 930,455 880,490 840,587"]]],["TANQUE",[["p","530,262 600,205 680,180 760,190 810,235 830,262 800,285 745,250 680,207 625,212 640,255 720,340 780,390 770,408 640,385 570,405 520,400 465,365 500,320"]]],["ABA_TANQUE_D",[["p","625,212 680,207 760,240 800,285 870,300 905,385 905,408 850,410 790,446 752,440 780,395 720,340 640,255"]]],["CAR_LAT_D",[["p","375,365 465,368 520,405 570,405 625,405 630,440 600,465 555,468 510,495 450,520 420,500 390,440"]]],["CAR_TRAS_D",[["p","55,222 120,222 215,290 300,318 380,350 345,372 290,370 210,337 140,297 75,250"]]],["BANCO",[["p","120,215 140,208 300,232 345,262 420,285 480,285 528,262 528,290 490,345 455,362 390,357 300,315 215,290 130,240"]]],["ALCA_TRAS_D",[["p","85,222 130,230 205,268 212,287 170,284 95,242"]]],["LANTERNA",[["p","56,235 75,236 104,272 97,281 75,266"]]],["SUPORTE_PLACA",[["p","45,348 100,335 130,335 60,415 20,463 2,437"]]],["RABETA",[["p","42,305 100,301 150,318 120,338 45,334"]]],["SETA_TD",[["p","76,310 118,304 128,318 118,332 80,336"]]],["ESCAPE",[["p","80,495 130,480 250,535 380,585 448,632 400,648 290,642 160,585 85,540"],["p","420,636 560,653 685,645 735,590 748,545 745,490 722,465 735,452 762,465 776,510 770,560 745,610 700,652 650,665 440,658"]]],["PROT_ESCAPE",[["p","130,482 250,535 380,585 448,632 400,646 300,638 200,575 150,520"]]],["TAMPA_MOTOR_D",[["p","545,545 580,508 660,515 700,545 695,590 650,618 590,615 550,595"]]],["ESTRIBO_D",[["p","315,490 330,487 365,525 440,530 530,503 527,540 537,600 525,630 490,602 440,562 370,552 320,545"]]],["PED_TRAS_D",[["p","314,490 335,487 368,550 345,556"]]],["PEDAL_FREIO",[["p","460,615 540,628 650,620 653,636 580,646 490,643"]]],["PED_DIANT_D",[["p","552,600 578,600 576,660 551,660"]]],["CAR_DIANT",[["p","880,190 915,137 980,165 1005,235 960,240 1000,325 975,338 930,315 885,240 855,205"]]],["FAROL",[["p","960,238 1005,235 1015,290 1005,330 983,312"]]],["SETA_DD",[["p","893,218 912,205 934,212 936,232 910,241"]]],["MACARRAO",[["p","790,125 830,118 850,150 835,190 805,165"]]],["GUIDAO",[["p","800,168 830,185 862,222 848,240 815,232 812,195"]]],["MANETE_FREIO",[["p","745,168 795,150 818,158 790,172 757,183"]]],["BOTOES_D",[["p","750,130 780,121 788,150 757,160"]]],["ACELERADOR",[["p","685,143 750,132 757,158 690,166"]]],["RETRO_D",[["p","693,20 712,10 752,14 768,42 760,65 730,78 702,62"],["p","758,64 770,58 800,95 800,125 785,125 785,100"]]],["RETRO_E",[["p","845,30 855,12 878,18 884,50 870,68 845,60"],["p","855,65 867,68 853,100 854,130 840,130 842,95"]]]],"frente":[["PNEU_DIANT",[["p","283,832 362,832 365,1100 350,1175 320,1193 292,1175 278,1100"]]],["PARALAMA_DIANT",[["p","255,640 330,628 390,640 403,755 360,820 325,836 285,825 235,755"]]],["ESCAPE",[["p","107,415 145,412 155,500 160,600 150,623 120,610 98,520"],["p","168,660 215,650 260,580 290,573 292,597 228,660 220,725 192,734 170,705"]]],["BANCO",[["p","258,150 300,132 350,135 385,190 390,215 370,230 270,230 240,215"]]],["ALCA_TRAS_D",[["p","235,190 250,125 300,116 300,127 262,136 245,197"]]],["ALCA_TRAS_E",[["p","325,116 365,125 392,185 400,212 385,197 358,136 325,127"]]],["TANQUE",[["p","265,230 375,228 392,264 255,268"]]],["ABA_TANQUE_D",[["p","150,300 200,268 215,280 215,480 240,500 205,588 180,570 158,480"]]],["ABA_TANQUE_E",[["p","415,280 455,268 485,330 487,420 460,575 430,588 398,510 430,480"]]],["CAR_DIANT",[["p","205,295 260,262 375,262 437,300 437,350 420,470 395,520 325,545 250,510 215,430 202,350"]]],["FAROL",[["p","243,400 300,425 345,425 402,400 390,470 370,500 320,512 280,500 255,460"]]],["SETA_DD",[["p","96,343 130,326 180,335 200,345 195,360 150,373 110,366"]]],["SETA_DE",[["p","440,343 470,330 510,325 543,343 525,367 490,374 455,361"]]],["PEDAL_FREIO",[["p","122,681 148,680 155,650 165,652 158,696 124,695"]]],["PED_DIANT_D",[["p","87,628 155,630 166,645 150,657 93,652"]]],["PEDAL_MARCHA",[["p","410,652 420,650 430,686 453,686 451,700 420,699"]]],["PED_DIANT_E",[["p","410,637 420,630 487,630 486,651 425,657"]]],["MACARRAO",[["p","190,188 235,200 255,240 240,292 220,255 190,212"]]],["GUIDAO",[["p","395,262 405,222 435,205 450,215 430,245 405,282"]]],["ACELERADOR",[["p","38,171 145,174 145,201 40,201"]]],["BOTOES_D",[["p","145,168 180,165 192,200 170,207 145,201"]]],["MANETE_FREIO",[["p","25,228 130,216 180,212 182,232 120,232 45,247 28,246"]]],["BOTOES_E",[["p","455,172 500,168 502,208 470,215 455,205"]]],["MANETE_EMBR",[["p","468,218 520,223 600,238 604,255 585,258 520,245 470,242"]]],["RETRO_D",[["p","12,35 25,15 90,20 125,65 118,88 85,96 20,62"],["p","115,78 185,125 193,160 178,160 175,130 110,90"]]],["RETRO_E",[["p","505,65 540,18 600,14 619,35 608,62 545,96 512,88"],["p","512,82 520,95 453,132 454,160 439,160 441,125"]]]],"traseira":[["PNEU_TRAS",[["p","225,978 352,978 350,1130 320,1180 288,1189 255,1178 230,1130"]]],["TANQUE",[["p","245,222 370,222 400,300 405,420 380,420 355,378 300,365 240,375 215,420 205,420 205,310"]]],["ABA_TANQUE_E",[["p","152,268 245,225 205,310 205,400 163,388 155,330"]]],["ABA_TANQUE_D",[["p","370,225 453,268 448,330 441,390 406,402 400,310"]]],["RABETA",[["p","165,565 225,575 375,575 435,560 395,640 375,745 240,745 215,650 190,605"]]],["CAR_TRAS_E",[["p","160,540 178,548 228,575 215,607 170,565"]]],["CAR_TRAS_D",[["p","440,532 425,548 372,575 392,607 432,562"]]],["BANCO",[["p","170,458 215,445 245,385 300,368 355,382 390,445 432,458 442,500 425,550 375,572 225,572 175,550 158,500"]]],["LANTERNA",[["p","217,645 240,627 350,627 371,645 350,663 240,663"]]],["ALCA_TRAS_E",[["p","85,543 110,527 170,532 178,552 215,607 155,602"]]],["ALCA_TRAS_D",[["p","430,533 485,526 501,542 440,598 392,607 415,550"]]],["PED_TRAS_E",[["p","72,690 135,687 160,694 158,708 75,714"]]],["PED_TRAS_D",[["p","428,690 515,685 518,708 430,710"]]],["SUPORTE_PLACA",[["p","242,748 350,748 385,790 393,815 393,977 198,977 198,815 215,790"]]],["SETA_TE",[["p","78,745 100,725 150,720 180,742 165,768 120,779 90,766"]]],["SETA_TD",[["p","408,745 440,725 485,723 509,745 495,768 450,777 425,768"]]],["ESCAPE",[["p","430,790 455,775 510,780 525,820 518,890 490,936 450,939 418,910 411,860"]]],["PROT_ESCAPE",[["p","440,778 505,765 526,805 520,842 470,822"]]],["GUIDAO",[["p","195,126 215,125 240,145 245,180 270,203 335,203 360,180 365,150 390,125 412,126 412,142 390,147 375,187 345,213 260,213 232,187 225,150 198,143"]]],["PAINEL",[["p","246,130 265,114 340,114 363,135 366,170 335,181 270,181 247,168"]]],["MANETE_EMBR",[["p","152,172 180,168 222,172 210,197 160,191"]]],["MANETE_FREIO",[["p","398,170 440,168 464,174 455,191 405,197"]]],["BOTOES_E",[["p","143,122 185,117 196,150 180,170 148,162"]]],["BOTOES_D",[["p","432,120 465,120 477,165 440,168 428,145"]]],["ACELERADOR",[["p","475,136 561,147 561,174 475,161"]]],["RETRO_E",[["p","12,45 35,18 92,20 117,52 105,78 45,81"],["p","110,60 180,95 184,120 172,120 168,104 106,74"]]],["RETRO_D",[["p","493,50 520,18 575,15 598,45 570,79 510,81"],["p","500,72 443,100 441,118 428,118 428,95 495,58"]]]],"guidao":[["TANQUE",[["p","475,510 570,497 665,510 690,600 692,770 745,745 775,790 745,1005 712,1005 660,937 575,928 490,937 440,1005 400,1005 370,800 400,745 462,770 455,600"]]],["ABA_TANQUE_E",[["p","272,610 310,520 345,486 400,540 470,520 455,600 462,770 400,745 340,730 285,667"]]],["ABA_TANQUE_D",[["p","870,610 835,520 803,486 745,540 670,520 690,600 692,770 745,745 805,728 860,667"]]],["BANCO",[["p","440,1005 480,955 575,937 660,950 712,1005"]]],["PAINEL",[["p","460,250 490,212 570,205 660,212 688,245 692,300 660,340 590,350 490,340 460,310"]]],["GUIDAO",[["p","365,312 410,312 445,345 480,395 530,402 620,402 670,395 700,350 745,312 800,310 800,342 755,344 720,377 690,427 600,434 540,434 460,427 420,362 370,347"]]],["MACARRAO",[["p","692,283 742,283 742,312 705,345 690,385 670,378 680,328"]]],["IGNICAO",[["e",573,370,27,25]]],["MANETE_EMBR",[["p","378,285 410,280 410,238 460,238 460,310 380,305"]]],["MANETE_FREIO",[["p","742,238 840,250 843,300 790,312 745,300"]]],["BOTOES_E",[["p","238,290 330,278 337,400 270,414 245,372"]]],["BOTOES_D",[["p","820,305 890,302 892,408 828,408"]]],["ACELERADOR",[["p","893,315 1090,353 1090,417 893,397"]]],["RETRO_E",[["p","16,130 45,90 180,77 240,125 244,180 155,231 50,202"],["p","240,163 330,193 357,235 360,300 333,300 338,235 320,214 240,190"]]],["RETRO_D",[["p","902,140 955,83 1010,78 1110,95 1131,140 1100,200 1000,231 925,195"],["p","905,163 908,190 842,207 824,247 803,247 808,210 830,188"]]]],"superior":[["PARALAMA_DIANT",[["p","8,382 30,345 65,338 62,422 30,414"]]],["CAR_DIANT",[["p","60,350 100,290 150,270 198,290 120,305 102,320 102,430 120,455 198,475 160,498 100,470 60,410"]]],["ESCAPE",[["p","800,215 830,200 1000,197 1036,208 1036,247 960,235 935,262 850,260 805,240"]]],["ESTRIBO_D",[["p","710,240 725,227 770,226 770,258 710,258"]]],["TANQUE",[["p","300,345 350,310 460,285 560,300 560,480 465,485 350,470 305,430 295,385"]]],["ABA_TANQUE_D",[["p","268,250 320,215 370,207 400,220 460,285 380,302 290,312"]]],["ABA_TANQUE_E",[["p","255,500 270,472 380,470 465,485 400,550 370,560 320,546"]]],["RABETA",[["p","1060,312 1110,325 1191,330 1191,440 1110,452 1060,465 1088,420 1088,360"]]],["BANCO",[["p","560,310 640,285 850,262 930,285 1060,325 1088,360 1088,420 1065,450 930,490 850,514 700,500 590,480 560,440"]]],["ALCA_TRAS_D",[["p","903,277 955,221 975,221 1107,285 1109,304 1060,302 970,257 930,285"]]],["ALCA_TRAS_E",[["p","903,500 950,552 975,557 1109,490 1109,471 1060,476 970,518 935,490"]]],["SETA_DD",[["p","111,240 122,209 145,209 160,240 145,272 118,266"]]],["SETA_DE",[["p","107,525 118,490 145,488 156,515 135,551 115,547"]]],["SETA_TD",[["p","1056,235 1075,201 1100,201 1107,240 1090,272 1066,263"]]],["SETA_TE",[["p","1058,540 1070,507 1095,504 1111,535 1090,574 1068,566"]]],["PED_DIANT_D",[["p","588,163 618,163 621,252 592,252"]]],["PED_DIANT_E",[["p","580,520 608,520 608,603 580,603"]]],["PED_TRAS_D",[["p","785,228 835,228 838,250 790,256"]]],["PED_TRAS_E",[["p","708,518 775,512 757,534 713,534"]]],["PEDAL_FREIO",[["p","511,212 528,207 540,226 592,242 588,252 535,239 514,238"]]],["PEDAL_MARCHA",[["p","451,501 469,501 469,533 451,533"]]],["PAINEL",[["p","102,320 120,305 197,305 202,455 120,455 102,430"]]],["MACARRAO",[["p","188,460 215,445 220,500 205,525 190,495"]]],["GUIDAO",[["p","224,290 240,250 258,250 250,295 260,330 260,440 252,480 243,520 222,520 224,465 240,440 240,330"]]],["IGNICAO",[["e",210,385,17,17]]],["BOTOES_D",[["p","245,203 265,190 297,203 286,237 250,247"]]],["ACELERADOR",[["p","267,182 293,77 329,88 298,190"]]],["MANETE_FREIO",[["p","242,60 250,50 261,60 246,140 230,187 213,187 235,130"],["p","188,230 215,208 232,225 212,272 188,266"]]],["BOTOES_E",[["p","213,545 270,538 284,575 270,594 218,592"]]],["MANETE_EMBR",[["p","190,545 207,540 213,610 201,702 184,707 195,640"]]],["RETRO_D",[["p","116,90 130,10 155,7 190,40 198,100 165,146"],["p","162,140 177,140 204,205 190,213"]]],["RETRO_E",[["p","84,690 90,630 135,604 168,635 160,700 105,746"],["p","138,605 173,530 215,518 215,533 187,542 155,608"]]]]}} };

  // pasta onde está este script (as fotos ficam ao lado dele)
  const SRC = (typeof document !== 'undefined') && ((document.currentScript && document.currentScript.src) ||
    ([...document.querySelectorAll('script[src]')].map(s => s.src).find(s => /mc-moto(\.min)?\.js/.test(s))) || '');
  const BASE = SRC ? new URL('.', SRC).href : '';

  const ESQUEMA = {
    tipo: 'esquema', vistas: VISTAS, zonaVista: ZONA_VISTA,
    codigos: codigosDe(DESENHO),
    dims: Object.fromEntries(VISTAS.map(([v]) => [v, [800, 480]]))
  };
  const CFG = { esquema: ESQUEMA };
  for (const [m, f] of Object.entries(FOTOS)) {
    CFG[m] = { tipo: 'foto', pasta: f.pasta, vistas: f.vistas, zonaVista: f.zonaVista, dims: f.dims, zonas: f.zonas, codigos: codigosDe(f.zonas) };
  }
  const cfgDe = modelo => CFG[modelo] || ESQUEMA;
  const vistaZona = cfg => {
    const r = {};
    for (const [z, v] of Object.entries(cfg.zonaVista)) if (!(v in r) || z === v) r[v] = z;
    return r;
  };

  const listarPecas = (modelo = 'start160-2025') => {
    const cfg = cfgDe(modelo);
    return CATALOGO.map(([codigo, nome, zona, lado]) => ({
      codigo, nome, zona, zonaNome: ZONAS[zona], lado,
      vistas: cfg.vistas.map(v => v[0]).filter(v => cfg.codigos[v].has(codigo))
    }));
  };

  const forma = s => {
    if (s[0] === 'p') return `<polygon class="f" points="${s[1]}"/>`;
    if (s[0] === 'e') return `<ellipse class="f" cx="${s[1]}" cy="${s[2]}" rx="${s[3]}" ry="${s[4]}"/>`;
    const [, cx, cy, rx, ry, ix, iy] = s;
    return `<path class="f" fill-rule="evenodd" d="M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0ZM${cx - ix} ${cy}a${ix} ${iy} 0 1 1 ${2 * ix} 0a${ix} ${iy} 0 1 1 ${-2 * ix} 0Z"/>`;
  };
  const desenhoFoto = (cfg, v, base) => {
    const [w, h] = cfg.dims[v];
    return `<image href="${base}${cfg.pasta}/${v}.webp" x="0" y="0" width="${w}" height="${h}"/>` +
      cfg.zonas[v].map(([c, shapes]) => P(c, shapes.map(forma).join(''))).join('');
  };

  // ---------- estilo ----------
  const CSS = `
:host{display:block;--mc-fundo:#fff;--mc-tinta:#1d2430;--mc-linha:#d9dde3;--mc-peca:#eef1f5;--mc-borda:#3a4756;
--mc-hover:#cfe3ff;--mc-ativo:#1565c0;--mc-neutro:#dcd9d4;--mc-neutro-borda:#8b8680;
font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--mc-tinta)}
*{box-sizing:border-box}
.w{background:var(--mc-fundo);border:1px solid var(--mc-linha);border-radius:12px;overflow:hidden}
.top{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--mc-linha);flex-wrap:wrap}
.mod{font-weight:700}.tag{font-size:12px;color:#6b6661;background:#f3f1ee;border-radius:99px;padding:2px 9px}
.tabs{display:flex;gap:4px;padding:8px;overflow-x:auto;border-bottom:1px solid var(--mc-linha)}
.tabs button{flex:none;min-height:40px;padding:0 14px;border:1px solid var(--mc-linha);background:#fff;border-radius:8px;font:inherit;color:inherit;cursor:pointer;position:relative}
.tabs button[aria-selected=true]{background:var(--mc-tinta);color:#fff;border-color:var(--mc-tinta)}
.tabs .q[hidden]{display:none}
.tabs .q{display:inline-block;min-width:18px;margin-left:6px;padding:0 5px;border-radius:9px;background:#d93025;color:#fff;font-size:11px;line-height:18px;text-align:center}
.st{position:relative;aspect-ratio:800/480;background:linear-gradient(#fafbfc,#f1f3f6);user-select:none;-webkit-user-select:none}
.st.ft{aspect-ratio:4/3;background:#fff}
svg{position:absolute;inset:0;width:100%;height:100%;touch-action:pan-y}
.st.z svg{touch-action:none}
.n .f{fill:var(--mc-neutro);stroke:var(--mc-neutro-borda);stroke-width:2}
.n .s{fill:none;stroke:var(--mc-neutro-borda);stroke-linecap:round}
.p{cursor:pointer;outline:none}
.p .f{fill:var(--mc-peca);stroke:var(--mc-borda);stroke-width:2;transition:fill .15s}
.p .s{fill:none;stroke:var(--mc-borda);stroke-linecap:round;stroke-linejoin:round;transition:stroke .15s}
.p .h{fill:transparent;stroke:transparent;stroke-width:14;stroke-linecap:round}
.p:hover .f,.p:focus-visible .f{fill:var(--mc-hover);stroke:var(--mc-ativo)}
.p:hover .s,.p:focus-visible .s{stroke:var(--mc-ativo)}
.p.mk .f{fill:var(--m);stroke:color-mix(in srgb,var(--m) 60%,#000)}
.p.mk .s{stroke:var(--m)}
.ft .p .f{fill:transparent;stroke:rgba(21,101,192,.38);stroke-width:1.5;vector-effect:non-scaling-stroke}
.ft .p:hover .f,.ft .p:focus-visible .f{fill:rgba(21,101,192,.28);stroke:var(--mc-ativo);stroke-width:2}
.ft .p.mk .f{fill:color-mix(in srgb,var(--m) 48%,transparent);stroke:var(--m);stroke-width:2.5}
.p.pl .f,.p.pl .s{animation:pl .6s ease-in-out 4}
@keyframes pl{50%{fill:rgba(255,213,74,.75);stroke:#e0a100}}
:host([somente-leitura]) .p{cursor:default}
:host([somente-leitura]) .p:not(.mk):hover .f{fill:var(--mc-peca);stroke:var(--mc-borda)}
:host([somente-leitura]) .p:not(.mk):hover .s{stroke:var(--mc-borda)}
:host([somente-leitura]) .ft .p:not(.mk):hover .f{fill:transparent;stroke:rgba(21,101,192,.38);stroke-width:1.5}
.bot{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:8px 10px;border-top:1px solid var(--mc-linha)}
.lbl{min-height:20px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lbl small{font-weight:400;color:#6b6661}
.zm{display:flex;gap:4px;flex:none}
.zm button{width:40px;height:40px;border:1px solid var(--mc-linha);background:#fff;border-radius:8px;font:600 18px/1 inherit;color:inherit;cursor:pointer}
button:focus-visible{outline:2px solid var(--mc-ativo);outline-offset:2px}
.w{position:relative}
.rg{min-height:40px;padding:0 12px;border:1px solid var(--mc-linha);background:#fff;border-radius:8px;font:600 14px/1 inherit;color:inherit;cursor:pointer;flex:none}
.rg b{display:inline-block;min-width:20px;margin-left:4px;padding:2px 6px;border-radius:10px;background:#d93025;color:#fff;font-size:12px}
.pn{position:fixed;inset:0;background:rgba(20,24,32,.5);display:flex;align-items:flex-end;justify-content:center;z-index:2147482000}
.pn[hidden]{display:none}
.cx{background:#fff;width:100%;max-height:92%;overflow:auto;border-radius:14px 14px 0 0;padding:14px 14px calc(16px + env(safe-area-inset-bottom));box-shadow:0 -8px 24px rgba(0,0,0,.2);color:var(--mc-tinta)}
@media (min-width:700px){.pn{align-items:center;padding:24px}.cx{max-width:560px;border-radius:14px;max-height:88vh;padding:20px}}
.st{max-height:72vh}
.cam{position:fixed;inset:0;background:#000;z-index:2147483000;display:flex;flex-direction:column}
.cam[hidden]{display:none}
.cam video{flex:1;min-height:0;width:100%;object-fit:contain;background:#000}
.cam .cb{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px calc(18px + env(safe-area-inset-bottom));background:#000}
.cam .cb button{min-height:48px;min-width:96px;border:1px solid #555;background:#1b1b1b;color:#fff;border-radius:10px;font:600 15px/1 system-ui,sans-serif;cursor:pointer}
.cam .cb .sh{width:74px;height:74px;min-width:74px;border-radius:50%;background:#fff;border:6px solid #9aa0a6;flex:none}
.cam .cb .sh:disabled{opacity:.5}
.cam .ms{color:#fff;text-align:center;padding:10px;font:15px/1.4 system-ui,sans-serif}
.fp{display:flex;align-items:center;justify-content:center;min-height:120px;border:2px dashed #b9c0ca;border-radius:10px;background:#fafbfc;overflow:hidden;color:#4a5361;font-size:14px;padding:8px;margin-bottom:8px}
.fp img{max-width:100%;max-height:240px;display:block;border-radius:6px}
.cbt{display:flex;gap:8px;flex-wrap:wrap}.cbt .bt{flex:1 1 180px}
.gk,.bl{padding:22px 16px 26px;display:flex;justify-content:center}
.gk[hidden],.bl[hidden],.main[hidden]{display:none}
.gk>div,.bl>div{width:100%;max-width:440px}
.gk h4,.bl h4{margin:0 0 4px;font-size:20px}.gk p,.bl p{margin:0 0 14px;color:#4a5361;font-size:15px}
.gk input{width:100%;min-height:56px;font:700 26px/1 system-ui,sans-serif;letter-spacing:.02em;padding:0 14px;border:2px solid #b9c0ca;border-radius:10px;color:inherit;text-align:center}
.gk input:focus{outline:none;border-color:var(--mc-ativo)}
.gk .bt,.bl .bt{width:100%;margin-top:12px;min-height:52px;font-size:16px}
.bl>div{border:2px solid #c8371e;border-radius:12px;padding:16px;background:#fff6f4}
.bl dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 6px;font-size:15px}.bl dt{color:#6b6661}.bl dd{margin:0;font-weight:600}
.rep{background:#fdecea;border-bottom:1px solid #f5c2bd;color:#8a1c12;padding:10px 12px;font-size:14px}
.rep[hidden]{display:none}.rep b{display:block;font-size:13px;margin-bottom:2px}.rep span{white-space:pre-wrap;overflow-wrap:anywhere}
.ed{display:inline-block;margin-left:6px;background:#fff3cd;color:#5c4400;border-radius:99px;padding:1px 8px;font-size:12px;font-weight:600}
.kmb{border:1px solid var(--mc-linha);background:#fff;border-radius:8px;min-height:32px;padding:0 10px;font:600 13px/1 inherit;color:inherit;cursor:pointer}
.cx h4{margin:0;font-size:17px}.cx .cd{font-size:12px;color:#6b6661;margin:2px 0 10px}
.reg{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--mc-linha)}
.reg img{width:64px;height:64px;object-fit:cover;border-radius:8px;flex:none;background:#eee}
.reg div{flex:1;min-width:0}.reg p{margin:0;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.reg small{color:#6b6661;font-size:12px}
.reg button{flex:none;min-height:36px;padding:0 10px;border:1px solid var(--mc-linha);background:#fff;border-radius:8px;font:13px inherit;color:#b3261e;cursor:pointer}
.reg.lk{cursor:pointer}
.fm label{display:block;font-size:13px;font-weight:600;margin:12px 0 5px}
.fm textarea{width:100%;min-height:80px;font:16px/1.4 system-ui,sans-serif;padding:8px 10px;border:1px solid #b9c0ca;border-radius:8px;resize:vertical;color:inherit}
.er{color:#b3261e;font-size:13px;min-height:18px;margin-top:6px}
.ac{display:flex;gap:8px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap}
.bt{min-height:44px;padding:0 16px;border-radius:8px;border:1px solid var(--mc-linha);background:#fff;font:600 15px/1 inherit;color:inherit;cursor:pointer}
.bt.pr{background:var(--mc-tinta);color:#fff;border-color:var(--mc-tinta)}
.bt:disabled{opacity:.5;cursor:wait}
.vz{color:#6b6661;font-size:14px;padding:6px 0}
.et{display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid var(--mc-linha)}
.et button{min-height:48px;border:0;background:#f3f4f6;font:600 15px/1.2 inherit;color:#4a5361;cursor:pointer;border-bottom:3px solid transparent;padding:6px 8px}
.et button[aria-selected=true]{background:#fff;color:var(--mc-tinta);border-bottom-color:#c8371e}
.et small{display:block;font-weight:400;font-size:12px;color:#6b6661}
.sck{padding:6px 12px 14px}.sck[hidden],.sav[hidden]{display:none}
.sck h5{margin:14px 0 4px;font-size:15px}
.ci{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--mc-linha);flex-wrap:wrap}
.ci>span{font-size:15px;flex:1 1 180px}
.ci.pb>span{color:#b3261e;font-weight:600}
.ci.fx>span::after{content:" · falta responder";color:#b3261e;font-size:12px;font-weight:400}
.sg{display:flex;gap:4px;flex:none}
.sg button{min-width:64px;min-height:42px;padding:0 10px;border:1px solid #b9c0ca;background:#fff;border-radius:8px;font:600 14px/1 inherit;color:inherit;cursor:pointer}
.sg button[aria-pressed=true]{background:var(--mc-tinta);color:#fff;border-color:var(--mc-tinta)}
.sg button.pbm[aria-pressed=true]{background:#b3261e;border-color:#b3261e}
.sg button:disabled{cursor:default}
.cf{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:1px solid var(--mc-linha)}
.cf .rs{font-size:14px;color:#4a5361}
.cf .bt.pr{background:#c8371e;border-color:#c8371e}
.av{position:absolute;left:10px;top:10px;font-size:12px;background:#fff8e1;border:1px solid #f0d48a;border-radius:8px;padding:4px 8px}
@media (prefers-reduced-motion:reduce){.p .f,.p .s{transition:none}.p.pl .f,.p.pl .s{animation:none;fill:rgba(255,213,74,.75)}}`;

  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TOQUE = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || ''));
  const fmtKm = n => Number(n).toLocaleString('pt-BR');
  // rascunho da triagem em andamento (um por aparelho), guardado com as fotos
  const RDB = {
    abrir() {
      return new Promise((ok, falha) => {
        try {
          const r = indexedDB.open('mc-moto', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('rascunho');
          r.onsuccess = () => ok(r.result); r.onerror = () => falha(r.error);
        } catch (e) { falha(e); }
      });
    },
    async op(modo, fn) {
      try {
        const db = await RDB.abrir();
        return await new Promise((ok, falha) => {
          const tx = db.transaction('rascunho', modo), st = tx.objectStore('rascunho');
          const req = fn(st);
          tx.oncomplete = () => ok(req && req.result); tx.onerror = () => falha(tx.error);
        });
      } catch (e) { return null; }
    },
    ler() { return RDB.op('readonly', st => st.get('atual')); },
    gravar(v) { return RDB.op('readwrite', st => st.put(v, 'atual')); },
    apagar() { return RDB.op('readwrite', st => st.delete('atual')); }
  };
  const resumo = d => d && ({ id: d.id, placa: d.placa, base: d.base, modelo: d.modelo, km: d.km, iniciadaEm: d.iniciadaEm,
    totalAvarias: (d.registros || []).length, checklistRespondidos: Object.keys(d.checklist || {}).length });
  const novoId = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  async function comprimir(arquivo, max = 1600, q = 0.8) {
    let fonte;
    try { fonte = await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); }
    catch (e) {
      fonte = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = falha; i.src = URL.createObjectURL(arquivo); });
    }
    const w0 = fonte.width, h0 = fonte.height, k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    c.getContext('2d').drawImage(fonte, 0, 0, c.width, c.height);
    return await new Promise((ok, falha) => c.toBlob(b => b ? ok(b) : falha(new Error('foto')), 'image/jpeg', q));
  }

  class McMoto extends HTMLElement {
    static get observedAttributes() { return ['modelo', 'modo', 'zona', 'somente-leitura', 'url-arquivos', 'cor-registro', 'placa', 'base', 'km-anterior', 'motivo-reprovacao', 'id-triagem']; }

    constructor() {
      super();
      this._marcas = new Map();
      this._regs = [];
      this._ck = {};
      this._etapa = 'avarias';
      this._km = null; this._iniciada = null; this._rid = null; this._bloqueio = null; this._verTok = 0;
      this._auto = new Set();
      this._urls = new Set();
      this._vista = 'esquerda';
      this._vb = [0, 0, 800, 480];
      this._zm = { k: 1 };
      this._pts = new Map();
      this.attachShadow({ mode: 'open' });
    }

    get modelo() { const m = this.getAttribute('modelo'); return MODELOS[m] ? m : 'start160-2025'; }
    get _cfg() { return cfgDe(this.modelo); }
    get _base() { const b = this.getAttribute('url-arquivos'); return b ? (b.endsWith('/') ? b : b + '/') : BASE; }

    connectedCallback() {
      if (this._ok) return;
      this._ok = true;
      const z = this.getAttribute('zona');
      if (this._cfg.zonaVista[z]) this._vista = this._cfg.zonaVista[z];
      this._montar();
      this._emit('pronto', { modelo: this.modelo, versao: VERSAO, pecas: listarPecas(this.modelo) });
    }

    attributeChangedCallback(nome, antes, agora) {
      if (!this._ok || antes === agora) return;
      if (nome === 'zona') { this.irParaZona(agora); return; }
      if (nome === 'placa') { this._topo(); this._verificar(); return; }
      if (nome === 'base' || nome === 'km-anterior' || nome === 'motivo-reprovacao' || nome === 'id-triagem') { this._topo(); return; }
      if (nome === 'somente-leitura') { this._topo(); this._ckRender(); this._tela(); return; }
      if (nome === 'modelo' || nome === 'url-arquivos') {
        if (!this._cfg.codigos[this._vista]) this._vista = this._cfg.vistas[0][0];
        this._abas(); this._topo(); this._desenhar();
        if (nome === 'modelo') this._emit('pronto', { modelo: this.modelo, versao: VERSAO, pecas: listarPecas(this.modelo) });
        return;
      }
      if (nome === 'cor-registro') { this._sinc(); return; }
      this._topo();
    }

    // ---------- API pública ----------
    marcar(codigo, cor = '#d93025') {
      if (!CAT[codigo]) return false;
      this._auto.delete(codigo);
      this._marcas.set(codigo, String(cor));
      this._aplicar();
      return true;
    }
    desmarcar(codigo) { this._auto.delete(codigo); const ok = this._marcas.delete(codigo); this._aplicar(); return ok; }
    limparMarcacoes() { this._marcas.clear(); this._auto.clear(); this._sinc(); }

    // ---------- registros de avaria (foto + observação) ----------
    registros() { return this._regs.map(r => ({ ...r })); }
    carregarRegistros(lista = []) {
      this._regs = (lista || []).filter(r => r && CAT[r.codigo]).map(r => ({ ...r, id: r.id || novoId() }));
      this._sinc();
    }
    removerRegistro(id) {
      const r = this._regs.find(x => x.id === id);
      if (!r) return false;
      this._regs = this._regs.filter(x => x.id !== id);
      if (r.existente) this._removidos = [...(this._removidos || []), id];
      if (this._urls.has(r.fotoUrl)) { URL.revokeObjectURL(r.fotoUrl); this._urls.delete(r.fotoUrl); }
      this._sinc();
      this._emit('avaria-removida', { id, codigo: r.codigo });
      return true;
    }
    limparRegistros() {
      this._urls.forEach(u => URL.revokeObjectURL(u)); this._urls.clear();
      this._regs = []; this._sinc(); this._fechar();
    }

    // peças com registro ficam marcadas automaticamente (a cor do portal, se houver, prevalece)
    _sinc() {
      const cor = this.getAttribute('cor-registro') || '#d93025';
      const com = new Set(this._regs.map(r => r.codigo));
      com.forEach(c => { if (!this._marcas.has(c) || this._auto.has(c)) { this._marcas.set(c, cor); this._auto.add(c); } });
      [...this._auto].forEach(c => { if (!com.has(c)) { this._auto.delete(c); this._marcas.delete(c); } });
      const b = this.shadowRoot && this.shadowRoot.querySelector('[data-r] b');
      if (b) b.textContent = this._regs.length;
      const ea = this.shadowRoot && this.shadowRoot.querySelector('.ea');
      if (ea) ea.textContent = this._regs.length + (this._regs.length === 1 ? ' registrada' : ' registradas');
      this._aplicar();
      this._salvarRascunho();
    }

    // ---------- etapa 2: checklist ----------
    etapa(qual) {
      if (qual !== 'avarias' && qual !== 'checklist') return;
      const mudou = this._etapa !== qual;
      this._etapa = qual;
      if (mudou) this._salvarRascunho();
      const sh = this.shadowRoot;
      sh.querySelectorAll('.et [data-e]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.e === qual)));
      sh.querySelector('.sav').hidden = qual !== 'avarias';
      this._sck.hidden = qual !== 'checklist';
      this._fechar();
      if (qual === 'checklist') this._ckRender();
    }
    checklist() {
      return CHECKLIST.map(([codigo, item, grupo, , normal]) => {
        const resposta = this._ck[codigo] || null;
        return { codigo, item, grupo, grupoNome: GRUPOS_CK[grupo], resposta, problema: resposta ? resposta !== normal : null };
      });
    }
    carregarChecklist(respostas) {
      this._ck = {};
      const lista = Array.isArray(respostas) ? respostas : Object.entries(respostas || {}).map(([codigo, resposta]) => ({ codigo, resposta }));
      lista.forEach(r => { if (r && CK[r.codigo] && CK[r.codigo].opcoes.includes(r.resposta)) this._ck[r.codigo] = r.resposta; });
      this._ckRender();
    }
    triagem() {
      const ck = this.checklist();
      return {
        id: this._rid, placa: this.getAttribute('placa') || '', base: this.getAttribute('base') || '', modelo: this.modelo,
        km: this._km, iniciadaEm: this._iniciada,
        registros: this.registros(), checklist: ck,
        edicao: !!this._edicao, registrosRemovidos: [...(this._removidos || [])],
        totalAvarias: this._regs.length, problemasChecklist: ck.filter(i => i.problema).length,
        checklistCompleto: ck.every(i => i.resposta), versao: VERSAO
      };
    }
    carregarTriagem(t = {}) {
      this._carregando = true;
      ['placa', 'base', 'modelo'].forEach(k => { if (t[k]) this.setAttribute(k, t[k]); });
      this._carregando = false;
      if (t.km) this._km = Number(t.km);
      if (t.iniciadaEm) this._iniciada = t.iniciadaEm;
      this._topo();
      this.carregarRegistros(t.registros || []);
      this.carregarChecklist(t.checklist || []);
    }
    // chame DEPOIS de gravar a triagem concluída com sucesso: libera o aparelho para a próxima moto
    async finalizarTriagem() {
      this._km = null; this._iniciada = null; this._rid = null; this._bloqueio = null; this._concluida = false; this._infoT = null;
      this._edicao = false; this._removidos = [];
      clearTimeout(this._tRas);
      this._carregando = true; this.removeAttribute('motivo-reprovacao'); this._carregando = false;
      this.limparRegistros(); this._ck = {}; this._mostrarFaltas = false;
      await RDB.apagar();
      this._ckRender(); this.etapa('avarias'); this._topo(); this._tela();
      if (this._gk) {
        this._gk.querySelector('input').value = '';
        this._gk.querySelector('h4').textContent = 'KM atual da moto';
        this._gk.querySelector('[data-ini]').textContent = 'Iniciar triagem';
      }
    }
    novaTriagem() { return this.finalizarTriagem(); }
    // uso administrativo (supervisor): apaga a triagem pendente sem concluir
    async descartarTriagem() {
      const d = (await RDB.ler()) || null;
      await this.finalizarTriagem();
      this._emit('triagem-descartada', resumo(d) || {});
      this._verificar();
    }
    concluir() {
      const faltam = CHECKLIST.filter(([c]) => !this._ck[c]);
      if (faltam.length) {
        this.etapa('checklist');
        this._ckRender(true);
        const el = this._sck.querySelector('.ci.fx');
        if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return false;
      }
      const t = this.triagem();
      t.concluidaEm = new Date().toISOString();
      this._concluida = t.concluidaEm;
      this._salvarRascunho();
      this._emit('triagem-concluida', t);
      return true;
    }
    _ckClique(ev) {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.fim !== undefined) { this.concluir(); return; }
      if (b.dataset.volta !== undefined) { this.etapa('avarias'); return; }
      if (!b.dataset.ck || this.hasAttribute('somente-leitura')) return;
      this._ck[b.dataset.ck] = b.dataset.v;
      this._ckRender(this._mostrarFaltas);
      this._salvarRascunho();
      this._emit('checklist-alterado', { codigo: b.dataset.ck, item: CK[b.dataset.ck].item, resposta: b.dataset.v, problema: b.dataset.v !== CK[b.dataset.ck].normal });
    }
    _ckRender(faltas) {
      if (!this._sck) return;
      if (faltas !== undefined) this._mostrarFaltas = faltas;
      const ro = this.hasAttribute('somente-leitura');
      const feitos = CHECKLIST.filter(([c]) => this._ck[c]).length, pb = CHECKLIST.filter(([c, , , , n]) => this._ck[c] && this._ck[c] !== n).length;
      const ec = this.shadowRoot.querySelector('.ec');
      if (ec) ec.textContent = `${feitos} de ${CHECKLIST.length}` + (pb ? ` · ${pb} problema(s)` : '');
      this._sck.innerHTML = Object.entries(GRUPOS_CK).map(([g, gn]) => `<h5>${gn}</h5>` +
        CHECKLIST.filter(i => i[2] === g).map(([c, item, , opcoes, normal]) => {
          const r = this._ck[c];
          return `<div class="ci${r && r !== normal ? ' pb' : ''}${!r && this._mostrarFaltas ? ' fx' : ''}"><span>${esc(item)}</span><div class="sg" role="group" aria-label="${esc(item)}">${opcoes.map(o =>
            `<button type="button" data-ck="${c}" data-v="${o}" aria-pressed="${r === o}"${o !== normal ? ' class="pbm"' : ''}${ro ? ' disabled' : ''}>${ROT_OPC[o]}</button>`).join('')}</div></div>`;
        }).join('')).join('') +
        (ro ? '' : `<div class="cf"><span class="rs">${feitos === CHECKLIST.length ? 'Checklist completo.' : `Faltam ${CHECKLIST.length - feitos} item(ns).`} ${this._regs.length} avaria(s) externa(s) registrada(s).</span>
<span><button class="bt" type="button" data-volta>← Avarias</button> <button class="bt pr" type="button" data-fim>Concluir triagem</button></span></div>`);
    }

    // ---------- telas: KM / bloqueio / triagem ----------
    _tela() {
      if (!this._main) return;
      const ro = this.hasAttribute('somente-leitura');
      const bloq = !ro && !!this._bloqueio, semKm = !ro && !bloq && !this._km;
      this._bl.hidden = !bloq; this._gk.hidden = !semKm; this._main.hidden = bloq || semKm;
      if (bloq) this._telaBloqueio();
      if (semKm) setTimeout(() => { const i = this._gk.querySelector('input'); if (i && !TOQUE) i.focus(); }, 50);
      this._topo();
    }
    _telaBloqueio() {
      const d = this._bloqueio;
      const quando = d.iniciadaEm ? new Date(d.iniciadaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
      this._bl.firstElementChild.innerHTML = `<h4>Triagem em andamento</h4>
<p>Este aparelho tem uma triagem iniciada e não concluída. Conclua essa triagem antes de iniciar outra.</p>
<dl><dt>Placa</dt><dd>${esc(d.placa)}</dd><dt>Modelo</dt><dd>${esc(MODELOS[d.modelo] || d.modelo)}</dd><dt>Base</dt><dd>${esc(d.base || '—')}</dd>
<dt>KM</dt><dd>${esc(fmtKm(d.km))}</dd><dt>Iniciada</dt><dd>${esc(quando)}</dd><dt>Avarias</dt><dd>${esc((d.registros || []).length)}</dd></dl>
<button class="bt pr" type="button" data-ret>Retomar triagem ${esc(d.placa)}</button>`;
    }
    _iniciar() {
      const inp = this._gk.querySelector('input'), er = this._gk.querySelector('.er');
      const km = Number(inp.value.replace(/\D/g, ''));
      const ant = Number(String(this.getAttribute('km-anterior') || '').replace(/\D/g, ''));
      if (!km) { er.textContent = 'Informe o KM atual da moto.'; inp.focus(); return; }
      if (ant && km < ant) { er.textContent = `KM menor que o último registrado (${fmtKm(ant)}). Confira o painel.`; inp.focus(); return; }
      const editando = !!this._km;
      this._km = km;
      if (!this._iniciada) {
        this._iniciada = new Date().toISOString(); this._rid = this.getAttribute('id-triagem') || ('t' + novoId().slice(1));
        this._infoT = { placa: this.getAttribute('placa') || '', base: this.getAttribute('base') || '', modelo: this.modelo };
        this._emit('triagem-iniciada', { id: this._rid, placa: this.getAttribute('placa') || '', base: this.getAttribute('base') || '', modelo: this.modelo, km, iniciadaEm: this._iniciada });
      } else if (editando) this._emit('km-alterado', { id: this._rid, km });
      this._salvarRascunho();
      this._tela();
    }
    _editarKm() {
      const inp = this._gk.querySelector('input');
      inp.value = this._km ? fmtKm(this._km) : '';
      this._gk.querySelector('h4').textContent = 'Corrigir KM atual';
      this._gk.querySelector('[data-ini]').textContent = 'Salvar KM';
      this._bl.hidden = true; this._main.hidden = true; this._gk.hidden = false;
      this._topo();
    }

    // ---------- rascunho (triagem iniciada e não concluída) ----------
    _snapshot() {
      const i = this._infoT || {};
      return { id: this._rid, placa: i.placa, base: i.base, modelo: i.modelo,
        km: this._km, iniciadaEm: this._iniciada, etapa: this._etapa, checklist: { ...this._ck }, concluidaEm: this._concluida || null,
        edicao: !!this._edicao, removidos: [...(this._removidos || [])], motivo: this.getAttribute('motivo-reprovacao') || '',
        registros: this._regs.map(({ fotoUrl, ...r }) => (fotoUrl && !fotoUrl.startsWith('blob:') ? { ...r, fotoUrl } : r)) };
    }
    _salvarRascunho() {
      if (!this._km || !this._rid || !this._infoT || this.hasAttribute('somente-leitura') || this._carregando) return;
      const d = this._snapshot();
      clearTimeout(this._tRas);
      this._tRas = setTimeout(() => RDB.gravar(d), 150);
    }
    // ---------- edição de triagem salva (AGUARDANDO APROVAÇÃO / AGUARDANDO EDIÇÃO) ----------
    // t = { id, placa, base, modelo, km, iniciadaEm, motivoReprovacao, registros: [{ id, codigo, observacao, criadoEm, fotoUrl, fotoId }], checklist: [{ codigo, resposta }] }
    // Retorna false se houver OUTRA triagem pendente neste aparelho (a tela de bloqueio é exibida).
    async editarTriagem(t = {}) {
      if (!t.id || !t.placa) throw new Error('editarTriagem: id e placa são obrigatórios');
      this.removeAttribute('somente-leitura');
      this._carregando = true;
      this.setAttribute('id-triagem', t.id); this.setAttribute('placa', t.placa);
      if (t.base) this.setAttribute('base', t.base);
      if (t.modelo) this.setAttribute('modelo', t.modelo);
      if (t.motivoReprovacao) this.setAttribute('motivo-reprovacao', t.motivoReprovacao); else this.removeAttribute('motivo-reprovacao');
      this._carregando = false;
      const d = await RDB.ler();
      if (d && d.id !== t.id) { this._bloqueio = d; this._tela(); this._emit('triagem-pendente', resumo(d)); return false; }
      if (d && d.id === t.id) { this._restaurar(d); return true; }
      this._urls.forEach(u => URL.revokeObjectURL(u)); this._urls.clear();
      this._infoT = { placa: t.placa, base: t.base || '', modelo: this.modelo };
      this._rid = t.id; this._km = Number(t.km) || null; this._iniciada = t.iniciadaEm || new Date().toISOString();
      this._edicao = true; this._removidos = []; this._concluida = false; this._bloqueio = null;
      this._regs = (t.registros || []).filter(r => CAT[r.codigo]).map(r => {
        const p = CAT[r.codigo];
        return { ...r, id: r.id || novoId(), nome: p.nome, zona: p.zona, zonaNome: ZONAS[p.zona], lado: p.lado, modelo: this.modelo, existente: true };
      });
      this._ck = {};
      (t.checklist || []).forEach(i => { if (i && CK[i.codigo] && CK[i.codigo].opcoes.includes(i.resposta)) this._ck[i.codigo] = i.resposta; });
      this._sinc(); this._ckRender(); this.etapa('avarias'); this._tela();
      this._salvarRascunho();
      this._emit('edicao-iniciada', { id: this._rid, placa: t.placa, base: t.base || '', modelo: this.modelo, km: this._km });
      return true;
    }

    async _verificar() {
      if (this.hasAttribute('somente-leitura') || !this._main || this._carregando) return;
      const tok = ++this._verTok;
      await new Promise(r => setTimeout(r, 0));
      // pendência = a gravada no aparelho ou, se o armazenamento falhar, a que está aberta na memória
      const d = (await RDB.ler()) || (this._rid && this._infoT ? this._snapshot() : null);
      if (tok !== this._verTok) return;
      const placa = this.getAttribute('placa') || '';
      if (!d) { this._bloqueio = null; this._tela(); return; }
      if (!placa || d.placa === placa) {
        if (d.id === this._rid) { this._bloqueio = null; this._tela(); return; }
        this._restaurar(d); return;
      }
      this._bloqueio = d;
      this._tela();
      this._emit('triagem-pendente', resumo(d));
    }
    _restaurar(d) {
      this._carregando = true;
      if (d.placa && this.getAttribute('placa') !== d.placa) this.setAttribute('placa', d.placa);
      if (d.base && this.getAttribute('base') !== d.base) this.setAttribute('base', d.base);
      if (d.modelo && this.getAttribute('modelo') !== d.modelo) this.setAttribute('modelo', d.modelo);
      this._carregando = false;
      this._urls.forEach(u => URL.revokeObjectURL(u)); this._urls.clear();
      this._infoT = { placa: d.placa, base: d.base, modelo: d.modelo };
      this._rid = d.id; this._km = d.km; this._iniciada = d.iniciadaEm; this._ck = { ...(d.checklist || {}) }; this._concluida = d.concluidaEm || false;
      this._edicao = !!d.edicao; this._removidos = [...(d.removidos || [])];
      if (d.motivo && !this.getAttribute('motivo-reprovacao')) { this._carregando = true; this.setAttribute('motivo-reprovacao', d.motivo); this._carregando = false; }
      this._regs = (d.registros || []).filter(r => CAT[r.codigo]).map(r => {
        const fotoUrl = r.foto instanceof Blob ? URL.createObjectURL(r.foto) : r.fotoUrl || '';
        if (fotoUrl.startsWith('blob:')) this._urls.add(fotoUrl);
        return { ...r, fotoUrl };
      });
      this._bloqueio = null;
      this._sinc(); this._ckRender();
      this.etapa(d.etapa === 'checklist' ? 'checklist' : 'avarias');
      this._tela();
      this._emit('triagem-retomada', resumo(d));
    }
    _retomar() { if (this._bloqueio) this._restaurar(this._bloqueio); }

    // ---------- câmera (sem anexar arquivo) ----------
    _abrirCamera() {
      return new Promise(async (fim) => {
        const cam = this._cam, video = cam.querySelector('video'), ms = cam.querySelector('.ms');
        const bs = cam.querySelector('[data-cs]'), bc = cam.querySelector('[data-cc]'), bf = cam.querySelector('[data-cf]');
        let stream = null, frente = false, feito = false;
        const parar = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; };
        const sair = v => { if (feito) return; feito = true; parar(); cam.hidden = true; bs.onclick = bc.onclick = bf.onclick = null; fim(v); };
        const ligar = async () => {
          parar(); bs.disabled = true;
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: frente ? 'user' : 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
          video.srcObject = stream; await video.play().catch(() => {});
          bs.disabled = false;
        };
        try {
          cam.hidden = false; ms.hidden = true;
          await ligar();
          try { const ds = await navigator.mediaDevices.enumerateDevices(); bf.hidden = ds.filter(x => x.kind === 'videoinput').length < 2; } catch (e) { bf.hidden = true; }
        } catch (e) { cam.hidden = true; parar(); fim({ erro: e }); return; }
        bc.onclick = () => sair(null);
        bf.onclick = async () => { frente = !frente; try { await ligar(); } catch (e) { sair({ erro: e }); } };
        bs.onclick = () => {
          const w0 = video.videoWidth, h0 = video.videoHeight;
          if (!w0) return;
          const k = Math.min(1, 1600 / Math.max(w0, h0));
          const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
          c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
          c.toBlob(b => sair(b || { erro: new Error('captura') }), 'image/jpeg', 0.8);
        };
      });
    }
    // reserva para celular/tablet quando a câmera ao vivo é bloqueada: abre a câmera nativa (capture), nunca a galeria
    _cameraNativa() {
      return new Promise(fim => {
        const inp = document.createElement('input');
        inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment');
        inp.style.display = 'none'; this.shadowRoot.appendChild(inp);
        inp.addEventListener('change', async () => {
          const f = inp.files && inp.files[0]; inp.remove();
          if (!f) return fim(null);
          if (f.lastModified && Date.now() - f.lastModified > 3 * 60 * 1000) return fim({ erro: new Error('antiga') });
          try { fim(await comprimir(f)); } catch (e) { fim({ erro: e }); }
        }, { once: true });
        inp.click();
      });
    }

    _fechar() { if (this._pn) { this._pn.hidden = true; this._cx.innerHTML = ''; } }

    _abrirPeca(codigo) {
      const p = CAT[codigo], ro = this.hasAttribute('somente-leitura');
      const regs = this._regs.filter(r => r.codigo === codigo);
      this._cx.innerHTML = `<h4>${esc(p.nome)}</h4><div class="cd">${esc(codigo)} · ${esc(ZONAS[p.zona])}</div>
<div class="ls">${regs.map(r => this._linha(r, !ro)).join('') || (ro ? '<div class="vz">Nenhuma avaria registrada nesta peça.</div>' : '')}</div>
${ro ? '<div class="ac"><button class="bt" data-x>Fechar</button></div>' : `<div class="fm">
<label>Foto da avaria (obrigatória)</label>
<div class="fp"><span>Nenhuma foto ainda</span></div>
<div class="cbt"><button class="bt pr" type="button" data-cam>Abrir câmera</button><button class="bt" type="button" data-nat hidden>Usar câmera do aparelho</button></div>
<label for="ob">Observação (obrigatória)</label>
<textarea id="ob" maxlength="500" placeholder="Ex.: risco profundo de 5 cm na lateral, trinca no suporte"></textarea>
<div class="er" role="alert"></div>
<div class="ac"><button class="bt" data-x>Cancelar</button><button class="bt pr" data-s>Salvar avaria</button></div></div>`}`;
      this._pn.hidden = false;
      this._ligarLista();
      this._cx.querySelector('[data-x]').addEventListener('click', () => this._fechar());
      if (ro) return;
      let arq = null;
      const box = this._cx.querySelector('.fp'), bcam = this._cx.querySelector('[data-cam]'), bnat = this._cx.querySelector('[data-nat]');
      const er = this._cx.querySelector('.er'), ob = this._cx.querySelector('textarea'), sv = this._cx.querySelector('[data-s]');
      const usar = res => {
        if (!res) return;
        if (!(res instanceof Blob)) {
          er.textContent = res.erro && res.erro.message === 'antiga'
            ? 'Essa foto não foi tirada agora. Fotografe a avaria com a câmera.'
            : 'Não foi possível usar a foto. Tente de novo.';
          return;
        }
        arq = res;
        const u = URL.createObjectURL(res);
        let img = box.querySelector('img');
        if (!img) { box.innerHTML = ''; img = document.createElement('img'); box.appendChild(img); }
        if (img.dataset.u) URL.revokeObjectURL(img.dataset.u);
        img.src = u; img.dataset.u = u; img.alt = 'Foto da avaria';
        bcam.textContent = 'Tirar outra foto'; er.textContent = '';
      };
      bcam.addEventListener('click', async () => {
        er.textContent = '';
        const temAoVivo = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
        if (!temAoVivo) {
          if (TOQUE) return usar(await this._cameraNativa());
          er.textContent = 'Este navegador não liberou a câmera. Use o celular/tablet ou um navegador atualizado.';
          return;
        }
        const res = await this._abrirCamera();
        if (res && !(res instanceof Blob) && res.erro) {
          if (TOQUE) { bnat.hidden = false; er.textContent = 'A câmera ao vivo não abriu aqui. Toque em "Usar câmera do aparelho".'; }
          else er.textContent = 'Não foi possível abrir a câmera. Permita o acesso à câmera no navegador (ícone ao lado do endereço) e tente de novo.';
          return;
        }
        usar(res);
      });
      bnat.addEventListener('click', async () => usar(await this._cameraNativa()));
      sv.addEventListener('click', async () => {
        const obs = ob.value.trim();
        if (!arq) { er.textContent = 'Tire a foto da avaria.'; return; }
        if (obs.length < 3) { er.textContent = 'Escreva a observação da avaria.'; ob.focus(); return; }
        sv.disabled = true; sv.textContent = 'Salvando…';
        try {
          const foto = await comprimir(arq);
          const fotoUrl = URL.createObjectURL(foto); this._urls.add(fotoUrl);
          const r = { id: novoId(), codigo, nome: p.nome, zona: p.zona, zonaNome: ZONAS[p.zona], lado: p.lado,
            modelo: this.modelo, vista: this._vista, observacao: obs, foto, fotoUrl, criadoEm: new Date().toISOString() };
          this._regs.push(r);
          this._sinc();
          this._fechar();
          this._emit('avaria-registrada', { ...r });
        } catch (e) {
          er.textContent = 'Não foi possível ler a foto. Tente de novo.';
          sv.disabled = false; sv.textContent = 'Salvar avaria';
        }
      });
    }

    _linha(r, podeRemover, link) {
      const quando = r.criadoEm ? new Date(r.criadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
      const src = r.fotoUrl && /^(blob:|https?:|\/|\.\/|data:image\/)/.test(r.fotoUrl) ? r.fotoUrl : '';
      return `<div class="reg${link ? ' lk' : ''}" data-id="${esc(r.id)}" data-c="${esc(r.codigo)}">${src ? `<img src="${esc(src)}" alt="Foto da avaria">` : '<img alt="">'}
<div>${link ? `<small>${esc(CAT[r.codigo].nome)}</small>` : ''}<p>${esc(r.observacao || '')}</p><small>${esc(quando)}</small></div>
${podeRemover ? '<button type="button" data-del>Excluir</button>' : ''}</div>`;
    }

    _ligarLista() {
      this._cx.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', ev => {
        ev.stopPropagation();
        const row = b.closest('.reg');
        if (b.dataset.ok) { const c = row.dataset.c; this.removerRegistro(row.dataset.id); this._abrirPeca(c); }
        else { b.dataset.ok = '1'; b.textContent = 'Confirmar'; }
      }));
      this._cx.querySelectorAll('.reg.lk').forEach(row => row.addEventListener('click', () => {
        const c = row.dataset.c; this._fechar(); this.destacar(c);
      }));
    }

    _abrirLista() {
      const ro = this.hasAttribute('somente-leitura');
      this._cx.innerHTML = `<h4>Avarias registradas (${this._regs.length})</h4><div class="cd">Toque num registro para ver a peça</div>
<div class="ls">${this._regs.map(r => this._linha(r, false, true)).join('') || `<div class="vz">${ro ? 'Nenhuma avaria registrada.' : 'Nenhuma avaria ainda. Toque numa peça da moto para registrar.'}</div>`}</div>
<div class="ac"><button class="bt" data-x>Fechar</button></div>`;
      this._pn.hidden = false;
      this._ligarLista();
      this._cx.querySelector('[data-x]').addEventListener('click', () => this._fechar());
    }
    marcacoes() { return [...this._marcas].map(([codigo, cor]) => ({ codigo, cor })); }
    listarPecas() { return listarPecas(this.modelo); }

    irParaZona(zona) {
      const v = this._cfg.zonaVista[zona];
      if (!v) return false;
      this._irVista(v);
      return true;
    }

    destacar(codigo) {
      if (!CAT[codigo]) return false;
      const cfg = this._cfg;
      if (!cfg.codigos[this._vista].has(codigo)) {
        const v = cfg.vistas.map(x => x[0]).find(x => cfg.codigos[x].has(codigo));
        if (v) this._irVista(v);
      }
      const gs = this._svg.querySelectorAll(`.p[data-c="${codigo}"]`);
      gs.forEach(g => { g.classList.remove('pl'); void g.getBBox(); g.classList.add('pl'); });
      clearTimeout(this._tpl);
      this._tpl = setTimeout(() => gs.forEach(g => g.classList.remove('pl')), 2500);
      this._rotulo(codigo);
      return true;
    }

    // ---------- interno ----------
    _emit(tipo, dados) { this.dispatchEvent(new CustomEvent(tipo, { detail: dados, bubbles: true, composed: true })); }

    _montar() {
      const sh = this.shadowRoot;
      sh.innerHTML = `<style>${CSS}</style><div class="w">
<div class="top"><span class="mod"></span><span><button class="kmb" type="button" data-km hidden>Alterar KM</button> <span class="tag"></span></span></div>
<div class="gk" hidden><div><h4>KM atual da moto</h4><p>Informe o KM do painel para iniciar a triagem.</p>
<input type="text" inputmode="numeric" autocomplete="off" enterkeyhint="go" aria-label="KM atual" placeholder="0">
<div class="er" role="alert"></div><button class="bt pr" type="button" data-ini>Iniciar triagem</button></div></div>
<div class="bl" hidden><div></div></div>
<div class="main">
<div class="rep" hidden><b>Triagem reprovada — corrija e conclua novamente</b><span></span></div>
<div class="et" role="tablist"><button role="tab" data-e="avarias" aria-selected="true">1 · Avarias externas<small class="ea">0 registradas</small></button><button role="tab" data-e="checklist" aria-selected="false">2 · Checklist<small class="ec">0 de ${CHECKLIST.length}</small></button></div>
<div class="sav">
<div class="tabs" role="tablist"></div>
<div class="st"><svg viewBox="0 0 800 480" xmlns="http://www.w3.org/2000/svg"></svg><div class="av" hidden>Modo 3D chega na Fase 2 — exibindo 2D</div></div>
<div class="bot"><div class="lbl">Toque numa peça <small>· deslize para trocar de vista</small></div>
<button class="rg" type="button" data-r>Registros<b>0</b></button>
<div class="zm"><button data-z="-" aria-label="Diminuir zoom">−</button><button data-z="0" aria-label="Zoom original">⟲</button><button data-z="+" aria-label="Aumentar zoom">+</button></div></div>
</div>
<div class="sck" hidden></div>
</div>
<div class="cam" hidden><div class="ms" hidden></div><video playsinline autoplay muted></video><div class="cb"><button type="button" data-cc>Cancelar</button><button type="button" class="sh" data-cs aria-label="Tirar foto"></button><button type="button" data-cf>Trocar câmera</button></div></div>
<div class="pn" hidden><div class="cx" role="dialog" aria-modal="true"></div></div></div>`;
      this._svg = sh.querySelector('svg');
      this._st = sh.querySelector('.st');
      this._lbl = sh.querySelector('.lbl');
      this._pn = sh.querySelector('.pn');
      this._cx = sh.querySelector('.cx');
      sh.querySelector('[data-r]').addEventListener('click', () => this._abrirLista());
      this._sck = sh.querySelector('.sck');
      this._gk = sh.querySelector('.gk'); this._bl = sh.querySelector('.bl'); this._main = sh.querySelector('.main');
      this._cam = sh.querySelector('.cam');
      const kmIn = this._gk.querySelector('input');
      kmIn.addEventListener('input', () => {
        const d = kmIn.value.replace(/\D/g, '').slice(0, 7);
        kmIn.value = d ? fmtKm(d) : '';
        this._gk.querySelector('.er').textContent = '';
      });
      kmIn.addEventListener('keydown', ev => { if (ev.key === 'Enter') this._iniciar(); });
      this._gk.querySelector('[data-ini]').addEventListener('click', () => this._iniciar());
      sh.querySelector('[data-km]').addEventListener('click', () => this._editarKm());
      this._bl.addEventListener('click', ev => { if (ev.target.closest('[data-ret]')) this._retomar(); });
      sh.querySelector('.et').addEventListener('click', ev => { const b = ev.target.closest('[data-e]'); if (b) this.etapa(b.dataset.e); });
      this._sck.addEventListener('click', ev => this._ckClique(ev));
      this._pn.addEventListener('click', ev => { if (ev.target === this._pn) this._fechar(); });
      sh.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !this._pn.hidden) this._fechar(); });

      sh.querySelector('.tabs').addEventListener('click', ev => {
        const b = ev.target.closest('button[data-v]');
        if (b) this._irVista(b.dataset.v);
      });
      sh.querySelector('.zm').addEventListener('click', ev => {
        const b = ev.target.closest('button[data-z]');
        if (!b) return;
        const z = b.dataset.z;
        if (z === '0') this._zoom(1);
        else this._zoom(this._zm.k * (z === '+' ? 1.4 : 1 / 1.4));
      });

      this._svg.addEventListener('click', ev => {
        if (this._arrastou) { this._arrastou = false; return; }
        const g = ev.target.closest && ev.target.closest('.p');
        if (g) this._clicou(g.dataset.c);
      });
      this._svg.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        const g = ev.target.closest && ev.target.closest('.p');
        if (g) { ev.preventDefault(); this._clicou(g.dataset.c); }
      });
      this._svg.addEventListener('pointerover', ev => {
        const g = ev.target.closest && ev.target.closest('.p');
        if (g && ev.pointerType === 'mouse') this._rotulo(g.dataset.c);
      });
      this._svg.addEventListener('wheel', ev => {
        if (!ev.ctrlKey && this._zm.k === 1) return;
        ev.preventDefault();
        this._zoom(this._zm.k * (ev.deltaY < 0 ? 1.15 : 1 / 1.15), this._pt(ev));
      }, { passive: false });

      this._svg.addEventListener('pointerdown', ev => {
        this._pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY });
        if (this._pts.size === 2) this._pinca = this._dist();
      });
      this._svg.addEventListener('pointermove', ev => {
        const p = this._pts.get(ev.pointerId);
        if (!p) return;
        const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
        p.x = ev.clientX; p.y = ev.clientY;
        if (this._pts.size === 2) {
          const d = this._dist();
          if (this._pinca) {
            const [a, b] = [...this._pts.values()];
            this._zoom(this._zm.k * d / this._pinca, this._pt({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }));
          }
          this._pinca = d;
          this._arrastou = true;
          return;
        }
        if (Math.hypot(ev.clientX - p.x0, ev.clientY - p.y0) > 8) this._arrastou = true;
        if (this._zm.k > 1) this._mover(dx, dy);
      });
      const fim = ev => {
        const p = this._pts.get(ev.pointerId);
        this._pts.delete(ev.pointerId);
        if (this._pts.size < 2) this._pinca = 0;
        if (!p || this._zm.k > 1 || this._pts.size) return;
        const dx = ev.clientX - p.x0, dy = ev.clientY - p.y0;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          const ids = this._cfg.vistas.map(v => v[0]);
          const i = ids.indexOf(this._vista);
          this._irVista(ids[(i + (dx < 0 ? 1 : -1) + ids.length) % ids.length]);
          this._arrastou = true;
        }
        if (!this._arrastou) return;
        setTimeout(() => { this._arrastou = false; }, 50);
      };
      this._svg.addEventListener('pointerup', fim);
      this._svg.addEventListener('pointercancel', fim);

      if (!this._cfg.codigos[this._vista]) this._vista = this._cfg.vistas[0][0];
      this._abas();
      this._topo();
      this._desenhar();
      this._ckRender();
      this._sinc();
      this._tela();
      this._verificar();
    }

    _abas() {
      this.shadowRoot.querySelector('.tabs').innerHTML = this._cfg.vistas.map(([v, n]) =>
        `<button role="tab" data-v="${v}">${n}<span class="q" hidden></span></button>`).join('');
    }

    _topo() {
      if (!this._svg) return;
      const sh = this.shadowRoot, foto = this._cfg.tipo === 'foto';
      sh.querySelector('.mod').textContent = [this.getAttribute('placa'), MODELOS[this.modelo], this.getAttribute('base'), this._km ? 'KM ' + fmtKm(this._km) : ''].filter(Boolean).join(' · ');
      sh.querySelector('[data-km]').hidden = !this._km || this.hasAttribute('somente-leitura') || !this._main || this._main.hidden;
      const mot = this.getAttribute('motivo-reprovacao') || '';
      const rp = sh.querySelector('.rep'); if (rp) { rp.hidden = !mot; rp.querySelector('span').textContent = mot; }
      if (this._edicao && !this.hasAttribute('somente-leitura')) { const ed = document.createElement('span'); ed.className = 'ed'; ed.textContent = 'Editando'; sh.querySelector('.mod').appendChild(ed); }
      sh.querySelector('.tag').textContent = (foto ? 'Fotos da frota' : 'Desenho esquemático provisório') + ' · v' + VERSAO;
      sh.querySelector('.av').hidden = this.getAttribute('modo') !== '3d';
      this._st.classList.toggle('ft', foto);
    }

    _desenhar() {
      this._fechar();
      const cfg = this._cfg;
      if (cfg.tipo === 'foto') {
        this._svg.innerHTML = desenhoFoto(cfg, this._vista, this._base);
      } else {
        this._svg.innerHTML = DESENHO[this._vista];
        this._svg.querySelectorAll('.p').forEach(g => {
          [...g.children].forEach(c => { const h = c.cloneNode(false); h.setAttribute('class', 'h'); g.appendChild(h); });
        });
      }
      const [w, h] = cfg.dims[this._vista];
      this._dim = [w, h];
      this.shadowRoot.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.v === this._vista)));
      this._aplicar();
      this._zoom(1);
    }

    _aplicar() {
      if (!this._svg) return;
      const cfg = this._cfg;
      this._svg.querySelectorAll('.p').forEach(g => {
        const cor = this._marcas.get(g.dataset.c);
        g.classList.toggle('mk', !!cor);
        if (cor) g.style.setProperty('--m', cor); else g.style.removeProperty('--m');
      });
      this.shadowRoot.querySelectorAll('.tabs button').forEach(b => {
        const n = [...this._marcas.keys()].filter(c => cfg.codigos[b.dataset.v].has(c)).length;
        const q = b.querySelector('.q');
        q.hidden = !n; q.textContent = n;
      });
    }

    _irVista(v) {
      if (!this._cfg.codigos[v]) return;
      const mudou = v !== this._vista;
      this._vista = v;
      this._desenhar();
      if (mudou) {
        const z = vistaZona(this._cfg)[v];
        this._emit('zona-alterada', { zona: z, zonaNome: ZONAS[z], vista: v });
      }
    }

    _clicou(codigo) {
      this._rotulo(codigo);
      const p = CAT[codigo];
      if (!this.hasAttribute('somente-leitura'))
        this._emit('peca-clicada', { codigo, nome: p.nome, zona: p.zona, zonaNome: ZONAS[p.zona], lado: p.lado, modelo: this.modelo, vista: this._vista });
      if (!this.hasAttribute('apenas-clique')) this._abrirPeca(codigo);
    }

    _rotulo(codigo) {
      const p = CAT[codigo];
      this._lbl.textContent = p.nome + ' ';
      const sm = document.createElement('small');
      sm.textContent = '· ' + codigo;
      this._lbl.appendChild(sm);
    }

    // ponto da tela -> coordenada do desenho, considerando o enquadramento (meet)
    _pt(ev) {
      const b = this._svg.getBoundingClientRect();
      const [vx, vy, vw, vh] = this._vb;
      const s = Math.min(b.width / vw, b.height / vh) || 1;
      const ox = (b.width - vw * s) / 2, oy = (b.height - vh * s) / 2;
      return { x: vx + (ev.clientX - b.left - ox) / s, y: vy + (ev.clientY - b.top - oy) / s };
    }

    _dist() { const [a, b] = [...this._pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }

    _mover(dx, dy) {
      const b = this._svg.getBoundingClientRect();
      const [vx, vy, vw, vh] = this._vb;
      const s = Math.min(b.width / vw, b.height / vh) || 1;
      this._aplicarVB(vx - dx / s, vy - dy / s, vw, vh);
    }

    _zoom(k, ancora) {
      const [W, H] = this._dim || [800, 480];
      k = Math.min(4, Math.max(1, k));
      const [vx, vy, vw, vh] = this._vb;
      const w = W / k, h = H / k;
      let nx, ny;
      if (k === 1) { nx = 0; ny = 0; }
      else if (ancora) { nx = ancora.x - (ancora.x - vx) * (w / vw); ny = ancora.y - (ancora.y - vy) * (h / vh); }
      else { nx = vx + (vw - w) / 2; ny = vy + (vh - h) / 2; }
      this._zm = { k };
      this._aplicarVB(nx, ny, w, h);
      this._st.classList.toggle('z', k > 1);
    }

    _aplicarVB(x, y, w, h) {
      const [W, H] = this._dim || [800, 480];
      x = Math.min(W - w, Math.max(0, x));
      y = Math.min(H - h, Math.max(0, y));
      this._vb = [x, y, w, h];
      this._svg.setAttribute('viewBox', `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
    }
  }

  if (typeof window !== 'undefined') {
    window.McMoto = {
      VERSAO, MODELOS, ZONAS,
      vistas: m => cfgDe(m).vistas,
      rascunhoAtual: async () => resumo(await RDB.ler()),
      CHECKLIST: CHECKLIST.map(([codigo, item, grupo, opcoes, normal]) => ({ codigo, item, grupo, grupoNome: GRUPOS_CK[grupo], opcoes, normal })),
      listarPecas
    };
    if (!customElements.get('mc-moto')) customElements.define('mc-moto', McMoto);
  }
  if (typeof module !== 'undefined') module.exports = { VERSAO, MODELOS, ZONAS, listarPecas, cfgDe, CHECKLIST, GRUPOS_CK };
})();
