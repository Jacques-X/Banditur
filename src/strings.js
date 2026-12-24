// ─────────────────────────────────────────────────────────────────────────────
// strings.js — all user-visible text in one place
// Edit this file to change any label, message, or template shown in the app.
// ─────────────────────────────────────────────────────────────────────────────

import { keys, revealLabel, inFileManager, computer, isWindows } from './lib/platform.js';

// ── Plain-language errors ─────────────────────────────────────────────────────
// Turns raw technical errors (HTTP codes, "Failed to fetch"...) into a plain
// Maltese sentence, keeping the original text in brackets for support.
export function friendlyError(raw) {
  const m = String(raw ?? '').trim();
  if (!m) return 'Xi ħaġa marret ħażin. Erġa\' pprova.';
  const low = m.toLowerCase();
  let nice = '';
  if (/failed to fetch|networkerror|load failed|network request failed/.test(low)) nice = 'Ma stajniex nikkonnettjaw mas-server. Iċċekkja l-internet u erġa\' pprova.';
  else if (/\b403\b|forbidden/.test(low)) nice = 'M\'għandekx permess għal din l-azzjoni.';
  else if (/\b404\b/.test(low)) nice = 'Ma nstabx dak li qed tfittex.';
  else if (/\b413\b|too large|payload/.test(low)) nice = 'Il-file huwa kbir wisq.';
  else if (/\b429\b|rate limit/.test(low)) nice = 'Wisq talbiet f\'daqqa. Stenna ftit u erġa\' pprova.';
  else if (/\b5\d\d\b|internal server|bad gateway|timeout|timed out/.test(low)) nice = 'Is-server għandu problema jew dam wisq. Erġa\' pprova aktar tard.';
  return nice ? `${nice} (${m.split('\n')[0].slice(0, 140)})` : m;
}

// ── Validation errors ─────────────────────────────────────────────────────────
export const ERR = {
  no_input_dir:    'Agħżel il-folder tar-ritratti.',
  no_photographer: 'L-isem tal-fotoġrafista huwa meħtieġ.',
  no_arw_dir:      'Agħżel il-folder bir-RAW files.',
  video_format:    'Huma supportati biss files .mp4, .mov, .mp3 u .wav.',
};

// ── Tool panel: buttons and status messages ───────────────────────────────────
export const TOOLS = {
  run_watermark:  'Ipproċessa l-Album',
  run_arw:        'Ikkonverti ARW → JPG',
  running_wm:     'Qed Jipproċessa…',
  running_arw:    'Qed Jikkonverti…',
  ready:          'Lest',
  starting:       'Qed jibda…',
  error_log:      'Żball — ara l-log.',
  progress:  pct => `Qed jipproċessa… ${pct}%`,
  done_wm:   (processed, failed, duplicates = 0, blurry = 0) =>
    `Lest — ${processed} ipproċessati${failed ? `, ${failed} imqabbla` : ''}${duplicates ? `, ${duplicates} duplikati mqabbżin` : ''}${blurry ? `, ${blurry} mċajpra mqabbżin` : ''}`,
  done_arw:  (converted, skipped) =>
    `Lest — ${converted} ikkonvertiti${skipped ? `, ${skipped} preteriti` : ''}`,
};

// ── Transcription panel ───────────────────────────────────────────────────────
export const TX = {
  idle:          'Lest. Waqqa\' video jew audio, jew ikklikkja biex tibda.',
  starting:      'Qed jibda…',
  transcribing:   pct => `Qed jittraskrivi… ${Math.round(pct)}%`,
  error:         msg => `Żball: ${msg}`,
  saved:         '✓ Issejvjat!',
  save_btn:      'Save SRT',
  save_error:    'Żball!',
  ts_hint:       'Ikklikkja biex tisma\'',
};

// ── Confirmation dialogs ──────────────────────────────────────────────────────
export const CONFIRM = {
  delete_post: 'Trid tħassar dan il-post?',
  reset_form:  'Trid tibda mill-ġdid? Il-caption, il-media u d-dati jitnaddfu mill-formola (id-drafts ssejvjati ma jintmessux).',
  past_time:   'Il-ħin magħżul diġà għadda. Il-post jiġi ppubblikat mal-ewwel run li jmiss. Tkompli?',
  quit_busy:   'Għad hawn xogħol għaddej (proċessar, traskrizzjoni, export jew download). Jekk tagħlaq issa, jintilef.',
  delete_event:'Trid tħassar dan l-avveniment?',
};

// ── Updates from GitHub (Settings → Aġġornamenti; lib/updates.js) ──
export const UPD = {
  title:        'Aġġornamenti',
  check:        'Iċċekkja issa',
  checking:     'Qed niċċekkja…',
  update:       'Aġġorna',
  updating:     'Qed jaġġorna…',
  restart_now:  'Erġa’ ibda biex tispiċċa',
  get not_set_up() { return `L-aġġornament awtomatiku jaħdem biss mill-app installata (${isWindows() ? 'Banditur.exe' : 'Banditur.app'}), mhux minn “tauri dev”.`; },
  up_to_date:   'Imġedded: għandek l-aħħar verżjoni.',
  available:    v => `Verżjoni ${v} hija lesta biex tinżel.`,
  pending:      'L-aġġornament tniżżel. Erġa’ ibda l-app biex jispiċċa.',
  offline:      'Ma stajtx nilħaq GitHub. Iċċekkja l-internet.',
  versions:     (cur, latest) => (latest && latest !== cur ? `Verżjoni ${cur} → ${latest}` : `Verżjoni ${cur}`),
  notes:        'X’inbidel',
  prompt_title: v => `Verżjoni ${v} hija lesta`,
  prompt_pending: 'L-aġġornament diġà tniżżel. Erġa’ ibda l-app biex jispiċċa.',
  prompt_no_notes: 'Ma nkitbet ebda nota għal din il-verżjoni.',
  prompt_later: 'Aktar tard',
  size:         bytes => `Download: ${bytes}`,
  piece:        { ui: 'interface', core: 'app', engine: 'engine' },
  downloading:  (piece, pct) => `Qed jinżel: ${piece}${Number.isFinite(pct) ? ` ${Math.round(pct)}%` : ''}…`,
  installing:   'Qed jinstalla…',
  busy_work:    'Stenna li jintemm ix-xogħol li għaddej (proċessar, traskrizzjoni, export jew download).',
  busy_update:  'Aġġornament ieħor diġà għaddej.',
  up_to_date_toast: 'Diġà imġedded.',
  get confirm_core() {
    return isWindows()
      ? 'Banditur se jingħalaq, jinstalla l-verżjoni l-ġdida u jerġa’ jinfetaħ waħdu. Tagħfasx xejn sakemm jerġa’ jinfetaħ.'
      : 'Banditur se jingħalaq għal ftit sekondi u jerġa’ jinfetaħ waħdu bil-verżjoni l-ġdida. Tagħfasx xejn sakemm jerġa’ jinfetaħ.';
  },
  get core_note() { return isWindows() ? 'L-app se tingħalaq, tinstalla u terġa’ tinfetaħ waħedha.' : ''; },
  confirm_yes:  'Aġġorna u erġa’ ibda',
  confirm_no:   'Mhux issa',
  done_ok:      v => `Banditur ġie aġġornat${v ? ` għal ${v}` : ''}.`,
  done_ok_ui:   v => `Banditur ġie aġġornat${v ? ` għal ${v}` : ''}. L-interface l-ġdida qed tinġarr.`,
  done_bad:     msg => `L-aġġornament falla: ${msg}`,
  failed_title: 'L-aħħar aġġornament falla',
  log_hint:     'Il-log: update.log fil-folder tal-komponenti (Settings → Komponenti).',
  get restarting() { return isWindows() ? 'Qed jagħlaq biex jinstalla…' : 'Qed jagħlaq biex jerġa’ jinfetaħ…'; },
};

// ── Models downloaded from GitHub (Settings → Komponenti, Traskrittura, Awdjo) ─────────────────────
export const MD = {
  names:        { 'maltese-whisper': 'Maltese model (traskrizzjoni)', 'nemotron-reuse': 'Awdjo model (NVIDIA RE-USE)' },
  downloading:  'qed jinżel',
  installed:    size => `imniżżel (${size})`,
  elsewhere:    'installat (kopja lokali)',
  missing:      'mhux imniżżel',
  unpublished:  'għadu mhux disponibbli',
  download:     'Niżżel',
  remove:       'Neħħi',
  removeAsk:    name => `Tneħħi “${name}” minn ${computer()}? Tista’ terġa’ tniżżlu.`,
  keep:         'Żomm',
  done:         name => `${name}: tniżżel.`,
  failed:       'Ma stajtx inniżżel il-model.',
  get help() { return `Il-models ma jiġux mal-app: jinżlu minn GitHub meta jkollok bżonn (jibqgħu fuq ${computer()}) u jistgħu jitneħħew minn hawn.`; },
  get tx_need() { return `It-traskrizzjoni bil-Malti teħtieġ il-model Malti (~837 MB). Jinżel darba waħda minn GitHub u jibqa’ fuq ${computer()}.`; },
  deviceTip:    'Fuq x’hiex jaħdem l-engine: GPU (CUDA, Metal) jew CPU.',
  tx_blocked:   'Niżżel il-model Malti qabel (it-traskrizzjoni bil-Malti ma taħdimx mingħajru).',
};

// ── Watermark packs (Ritratti) ────────────────────────────────────────
export const WM = {
  none_installed:  'L-ebda watermark installat — importa pack minn "Immaniġġja l-watermarks".',
  status: (packs, marks) => packs ? `Packs: ${packs} · Watermarks: ${marks}` : 'L-ebda pack installat.',
  empty_list:      'L-ebda pack installat għadu. Importa file .bwpack jew żid watermark ġdid.',
  meta:  (v, n) => `Version ${v} · Watermarks: ${n}`,
  show_list:       'Uri l-watermarks',
  portrait:        'portrait',
  landscape:       'landscape',
  export:          'Export',
  delete:          'Ħassar',
  remove:          'Neħħi',
  new_pack_opt:    '＋ Pack ġdid…',
  none_file:       'Xejn',
  file_filter:     'Watermark pack',
  confirm_install:   (name, v, n) => `Tinstalla l-pack "${name}" (version ${v}, watermarks: ${n})?`,
  confirm_update:    (name, from, to) => `Il-pack "${name}" diġà installat (version ${from}). Taġġornah għal version ${to}?`,
  confirm_downgrade: (name, v, installed) => `Il-pack "${name}" diġà installat b'version ${installed}, u dan il-file huwa version ${v}. Tissostitwih xorta waħda?`,
  confirm_delete:    (name, n) => `Tħassar il-pack "${name}" (watermarks: ${n}) minn dan il-kompjuter?`,
  confirm_remove:    (wm, pack) => `Tneħħi "${wm}" mill-pack "${pack}"?`,
  imported: name => `Il-pack "${name}" ġie installat.`,
  exported: name => `Il-pack "${name}" ġie esportat.`,
  deleted:  name => `Il-pack "${name}" tħassar.`,
  removed:  wm   => `"${wm}" tneħħiet.`,
  added:    wm   => `"${wm}" ġiet miżjuda.`,
  need_name:       'Daħħal l-isem tal-fotografu/a.',
  need_pack_name:  'Daħħal isem għall-pack il-ġdid.',
  need_file:       'Agħżel tal-inqas PNG waħda.',
  load_failed:     'Ma stajtx niġbed il-lista tal-watermarks.',
  error: e => `Żball: ${e}`,
};

// Report panel presets, custom-compare toggle, and CSV export button are
// static labels in index.html's markup (like the other rpt-* check-item
// labels there) rather than templated from here — REPORT above covers only
// the dynamically-generated print report / CSV content in main.js.

// ── Built-in post templates ───────────────────────────────────────────────────
// Shown in the template dropdown and injected into the caption textarea.
export const BUILTIN_TEMPLATES = [
  {
    name: 'Kondoljanzi',
    body:
      'Il-President u l-Kumitat tas-Soċjeta Mużikali Santa Katarina jixtiequ jwasslu ' +
      'l-kondoljanzi tagħhom lill-familja tal-mejjet/a [ISEM]. Nixtiequ li l-Mulej jagħti ' +
      's-saħħa lill-qraba waqt din it-telfa kbira.\n\nStrieħ fis-sliem.',
  },
  {
    name: 'Festa',
    body:
      '🎉 Festa ta\' [SANT]\n\n' +
      'Is-Soċjeta Mużikali Santa Katarina għandha l-pjaċir tħabbar il-programm tal-Festa ta\' [SANT].\n\n' +
      '📅 [DATA]\n📍 [POST]\n\nEjjew flimkien niċċelebraw din l-okkażjoni speċjali!',
  },
  {
    name: 'Kunċert',
    body:
      '🎶 Kunċert Mużikali\n\n' +
      'Is-Soċjeta Mużikali Santa Katarina tistieden lill-pubbliku għal Kunċert Mużikali.\n\n' +
      '📅 [DATA]\n🕗 [ĦIN]\n📍 [POST]\n\nDħul: [PREZZ / Bla Ħlas]',
  },
  {
    name: 'Tombla',
    body:
      '🎰 Tombla!\n\n' +
      'Is-Soċjeta Mużikali Santa Katarina qed torganizza Tombla b\'premjijiet attraenti!\n\n' +
      '📅 [DATA]\n🕗 [ĦIN]\n📍 [POST]',
  },
  {
    name: 'Laqgħa Ġenerali',
    body:
      'Is-Soċjeta Mużikali Santa Katarina tavża lill-Membri tagħha li ser tinżamm ' +
      'Laqgħa Ġenerali [ORDINARJA / STRAORDINARJA].\n\n' +
      '📅 Data: [DATA]\n🕗 Ħin: [ĦIN]\n📍 Post: [POST]\n\n' +
      'Il-preżenza tal-Membri hija meħtieġa.',
  },
  {
    name: 'Avviż Ġenerali',
    body:
      'Is-Soċjeta Mużikali Santa Katarina tħabbar lill-Membri u s-simpatizzanti tagħha li [DETTALJI].\n\n' +
      'Għal aktar informazzjoni, kuntattjana fuq [KUNTATT].',
  },
];

// ── YouTube downloader ───────────────────────────────────────────────────────
export const YT = {
  choose_output: 'Agħżel fejn issejvja',
  download_format: format => `Niżżel ${format}`,
  downloading:   format => `Qed iniżżel ${format}…`,
  converting:    format => format === 'MP3' ? 'Qed jikkonverti għal MP3…' : 'Qed jipprepara l-MP4…',
  done:  title => `Lest — ${title}`,
  open_file:     'Iftaħ il-file ↗',
  error:  msg  => `Żball: ${friendlyError(msg)}`,
  no_url:        'Daħħal URL ta\' YouTube.',
};

// BUG-17: MOCK_HISTORY (dead demo-mode data, unused anywhere in main.js) was
// removed here — leftover from an earlier no-backend demo mode.

// ── Subtitle editor (Traskrittura) ────────────────────────────────────────────
export const SUB = {
  // resume / recent
  resume_title:    name => `Għandek bidliet issejvjati għal ${name}`,
  resume_meta:     (when, n) => `Editjat ${when} · ${n} ${n === 1 ? 'subtitle' : 'subtitles'}`,
  resume_yes:      'Kompli',
  resume_no:       'Traskrivi mill-ġdid',
  recent:          'Riċenti',
  recent_delete:   name => `Ħassar il-bidliet issejvjati ta' ${name}`,
  recent_confirm:  'Ħassar?',
  recent_confirm_t:'Jitneħħew biss il-bidliet issejvjati. Il-video ma tintmessx.',
  recent_clear:    'Ħassar kollox',
  recent_cleared:  'Il-lista tar-riċenti tnaddfet.',

  missing_file:    'Il-file ma nstabx. Jista\' jkun li ġie mċaqlaq jew imħassar.',

  // list and bar
  cue_count:       n => `${n} ${n === 1 ? 'subtitle' : 'subtitles'}`,
  unsure_btn:      n => (n ? `${n} ${n === 1 ? 'kelma dubjuża' : 'kelmiet dubjużi'} · U` : 'L-ebda kelma dubjuża'),
  issue_btn:       n => (n ? `${n} diffiċli biex jinqraw · E` : 'Kollha faċli biex jinqraw'),
  issue_fast:      'mgħaġġel',
  issue_fast_t:    'Aktar minn 20 karattru kull sekonda: diffiċli biex jinqara.',
  issue_short:     'qasir',
  issue_short_t:   'Fuq l-iskrin għal inqas minn 0.7 sekonda.',
  issue_lines:     'twil wisq',
  issue_lines_t:   'Ma jitwaqqax fl-għadd ta\' linji li jippermetti dan l-istil. Aqsmu (B) jew qassar it-test.',
  seek_hint:       'Mur hawn',
  style_override:  'Style speċjali għal dan is-subtitle',
  big_line:        'Linja kbira',
  t_big:           'Linja kbira: kbira, inklinata, b\'ittri kbar, f\'nofs il-frame (P)',
  l_big:           'Linja kbira',
  edit_hint:       'Enter biex taċċetta · Esc biex tikkanċella',
  t_edit:          'Editja t-test (Enter)',
  t_wordPrev:      'Ċaqlaq l-ewwel kelma lejn is-subtitle ta\' qabel (1)',
  t_wordNext:      'Ċaqlaq l-aħħar kelma lejn is-subtitle li jmiss (2)',
  t_delete:        'Ħassar is-subtitle (Delete)',
  t_retx:          'Erġa’ traskrivi dan il-passaġġ',
  play:            'Play',
  pause:           'Pause',

  // reasons an action can't run
  cant:            'Dan ma jistax isir hawn.',
  no_cue:          'Agħżel subtitle l-ewwel.',
  no_word:         'Agħżel kelma l-ewwel (ikklikkjaha).',
  r_one_word:      'Dan is-subtitle fih kelma waħda biss.',
  r_no_next:       'M\'hemm l-ebda subtitle wara dan.',
  r_no_prev:       'M\'hemm l-ebda subtitle qabel dan.',
  r_split_pos:     'Qiegħed il-video fuq kelma f\'nofs is-subtitle biex taqsmu.',
  r_playhead:      'Qiegħed il-video fejn trid li ssir il-qasma l-ġdida.',
  undo_empty:      'M\'hemm xejn x\'tirtira.',
  redo_empty:      'M\'hemm xejn x\'terġa\' tagħmel.',
  no_unsure:       'L-ebda kelma dubjuża.',
  no_issues:       'Is-subtitles kollha faċli biex jinqraw.',

  // undo labels
  l_split:         'Split',
  l_gap:           'Gap',
  l_gaps:          'Tidy gaps',
  r_gap_pos:       'Qiegħed il-video f\'pawża bejn kelmtejn biex tħalli gap.',
  gap_off:         'Off',
  gaps_done:       'Il-captions tneħħew minn fuq il-pawżi twal.',
  gaps_none:       'M\'hemm xejn x\'tnaddaf.',
  gap_off_hint:    'Agħżel gap ikbar minn 0 qabel.',
  l_join:          'Għaqda',
  l_trimIn:        'Bidu',
  l_trimOut:       'Tmiem',
  l_roll:          'Punt tal-qtugħ',
  l_move:          'Ċaqlaq',
  l_wordtime:      'Ħin tal-kelma',
  word_first:      'L-ewwel kelma tibda meta jibda s-subtitle. Ċaqlaq is-subtitle, jew żid kelma qablu.',
  word_limit:      'Il-kelma ma tistax tgħaddi l-kliem ta\' ġenbha.',
  l_word:          'Ċaqlaq kelma',
  l_delete:        'Ħassar',
  l_edit:          'Test',
  l_keyword:       'Keyword',
  l_keywords:      'Keywords',
  l_style:         'Style tas-subtitle',
  l_place:         'Pożizzjoni tas-subtitle',
  l_behind:        'Subtitle wara l-ispeaker',
  matte_need:      (n) => `${n} subtitle wara l-ispeaker: trid taqta' l-ispeaker mill-video.`,
  matte_first:     ' L-ewwel darba jinżel mudell (~176 MB).',
  matte_ready:     'L-ispeaker maqtugħ — is-subtitles jidhru wara l-persuna.',
  matte_busy:      (p) => `Qed naqta' l-ispeaker… ${p}%`,
  matte_err:       (m) => `Ma setax jinqata' l-ispeaker: ${m}`,
  matte_off:       'Din l-għażla ma tkunx disponibbli fuq dan il-kompjuter: l-engine ma jaqtax l-ispeaker.',
  matte_mov:       'Fil-MOV (alpha) is-subtitles wara l-ispeaker joħorġu quddiem.',
  matte_missing:   'Is-subtitles wara l-ispeaker joħorġu quddiem: l-ispeaker għadu ma nqatax.',
  place_auto:      'Dan is-subtitle diġà qiegħed fil-pożizzjoni awtomatika.',
  l_resplit:       'Split mill-ġdid',
  l_names:         'Ismijiet',
  l_replace:       'Ibdel',
  l_articles:      'Artikli',
  undone:          label => `Irtirat: ${label}`,
  redone:          label => `Erġa\' sar: ${label}`,

  // style drawer
  yours:           'Tiegħek',
  delete_look:     'Ħassar dan l-istil',
  reset_cue_style: '✕ Bħall-bqija tal-video',
  own_style:       'Stil għalih',
  scope_note:      n => `Il-bidliet hawn taħt jgħoddu biss għas-subtitle #${n}.`,
  scope_none:      'Agħżel subtitle mil-lista jew mit-timeline biex tibdillu l-istil.',
  scope_locked:    'Dan jgħodd għall-video kollu',
  look_saved:      name => `Issejvjat: ${name}`,
  look_imported:   name => `Importat: ${name}`,
  bad_style:       'Dan mhuwiex file tal-istil tal-Banditur.',
  fonts_bundled:   'Inkluż',
  get fonts_system() { return `Fuq ${computer()}`; },
  no_logo:         'L-ebda logo',
  keywords_marked: n => `Ġew immarkati ${n} ${n === 1 ? 'keyword' : 'keywords'}. ${keys('⌘Z')} biex tirtira.`,
  keywords_none:   'Ma nstab l-ebda keyword ġdid.',
  guides_on:       'Is-safe area murija.',
  guides_off:      'Is-safe area moħbija.',

  // split / names / articles
  resplit_done:    (a, b) => `Is-subtitles nqasmu mill-ġdid (${a} → ${b}). ${keys('⌘Z')} biex tirtira.`,
  resplit_same:    'Diġà maqsumin hekk — xejn ma nbidel. Ibdel il-kliem għal kull subtitle jew il-karattri għal kull linja.',
  resplit_fit:     (n, lines) => `${n} ${n === 1 ? 'subtitle ma jidħolx' : 'subtitles ma jidħlux'} f'${lines === 1 ? 'linja waħda' : 'żewġ linji'} b'dan id-daqs.`,
  chars_capped:    n => `${n} (l-aktar li jidħol b'dan id-daqs)`,
  resplit_offer:   (name, n, long) => `${name} jaħdem l-aħjar b'${n} ${n === 1 ? 'kelma' : 'kelmiet'} għal kull subtitle${long ? `. ${long} ma jidħlux f'żewġ linji` : ''}.`,
  get articles_merged() { return `L-artikli ngħaqdu. ${keys('⌘Z')} biex tirtira.`; },
  names_none:      'L-ebda isem miktub b\'aktar minn mod.',
  name_correct:    'Ortografija korretta',
  replace_all:     'Ibdel kollox',
  names_applied:   (n, to) => `Inbidlu ${n} ${n === 1 ? 'kelma' : 'kelmiet'} għal "${to}".`,
  replaced:        n => (!n ? 'Ma nstab xejn.' : `Inbidlu ${n} ${n === 1 ? 'kelma' : 'kelmiet'}.`),
  art_dangling:    'artikolu waħdu',
  art_assim:       'ma jaqbilx',
  art_contraction: "f' + il → fil",
  articles_none:   'L-artikli jidhru tajbin.',
  caps_none:       'Ma nstab l-ebda isem b\'ittri żgħar.',
  caps_apply:      n => `Agħmel ${n} ${n === 1 ? 'isem' : 'ismijiet'} b'ittra kapitali`,
  caps_done:       n => `Inbidlu ${n} ${n === 1 ? 'kelma' : 'kelmiet'}. ${keys('⌘Z')} biex tirtira.`,
  caps_badge:      n => `${n} ${n === 1 ? 'isem' : 'ismijiet'} b'ittri żgħar`,
  myname_remove:   name => `Neħħi "${name}" mil-lista`,
  l_caps:          'Ittri kapitali',

  // export
  no_video:        'Dan il-file m\'għandux stampa. Tista\' tesporta SRT jew ASS biss.',
  exporting:       'Qed tesporta…',
  export_pct:      p => `Qed tesporta… ${Math.round(p)}%`,
  export_done:     name => `Lest: ${name}`,
  export_cancel:   'L-export ġiet ikkanċellata.',
  export_err:      msg => `L-export falliet: ${msg}`,
  export_busy:     'Diġà qed tesporta.',
  saved_file:      name => `Issejvjat: ${name}`,
  save_err:        msg => `Ma stajtx insejvja l-file: ${msg}`,
};

// ── Posts (Għodda → Posts: post maker) ────────────────────────────────────────
export const PM = {
  tab:            'Posts',
  templates:      'Templates',
  newTemplate:    '+ Template ġdida',
  edit:           'Editja t-template',
  remove:         'Ħassar',
  keep:           'Żomm',
  stageLabel:     'Il-post: iġbed ir-ritratt biex tpoġġih. Vleġeġ jċaqalqu r-ritratt, + u − ikabbru, 0 jirrisettja, żomm H biex taħbi l-overlay.',
  dropHint:       'Ħalli r-ritratt hawn',
  emptyTitle:     'Għad m\'hemm l-ebda template',
  emptyBody:      'Agħmel l-ewwel waħda: ikkarga overlay PNG ta\' 1080×1350 minn Photoshop u agħżel fejn jidher l-isem.',
  photo:          'Ritratt',
  pickPhoto:      'Agħżel ritratt…',
  changePhoto:    'Biddel ir-ritratt',
  photoHint:      'Iġbed ir-ritratt biex tpoġġih bħal ma jixraq fl-overlay. Skrollja jew uża s-slider biex tkabbar.',
  zoom:           'Zoom',
  reset:          'Erġa\' poġġi',
  hideOverlay:    'Aħbi l-overlay',
  text:           'Test',
  optional:       'fakultattiv',
  exportBtn:      'Export…',
  needPhoto:      'Agħżel ritratt l-ewwel.',
  needText:       label => `Imla "${label}" l-ewwel.`,
  lowResSoft:     'Ir-ritratt huwa ftit żgħir għal dan iz-zoom — jista\' jidher ftit artab.',
  lowResBad:      'Ir-ritratt huwa żgħir wisq għal dan iz-zoom u se jidher imċajpar. Agħżel ritratt akbar jew naqqas iz-zoom.',
  tooLong:        label => `"${label}" twil wisq biex jidħol fil-kaxxa. Qassru, jew kabbar il-kaxxa fit-template.`,
  exported:       name => `Issejvjat: ${name}`,
  exportFail:     'Ma stajtx noħloq ir-ritratt.',
  badImage:       'Ma stajtx niftaħ dan ir-ritratt. Prova JPG jew PNG.',
  loadFail:       'Ma stajtx ingħabbi t-templates.',
  overlayLoadFail:'Ma stajtx ingħabbi l-overlay.',
  draftOverlayLost:'L-overlay iffissat ta’ dan id-draft ma nstabx: qed jintuża l-overlay kurrenti tat-template.',
  draftPhotoGone:'Ir-ritratt oriġinali ma nstabx: id-draft jinfetaħ mingħajru.',
  draftPhotoChanged:'Ir-ritratt oriġinali nbidel minn mindu ssejvjat id-draft.',
  draftPhotoCopyLost:'Il-kopja tar-ritratt ta’ dan id-draft ma nstabitx.',
  deleteConfirm:  name => `Tħassar it-template "${name}"? Ma terġax tinkiseb.`,
  deleted:        'Template mħassra.',
  // Editor
  newTemplateTitle:  'Template ġdida',
  editTemplateTitle: 'Editja t-template',
  templateName:   'Isem it-template',
  overlayFile:    'Overlay (PNG 1080×1350, trasparenti)',
  pickOverlay:    'Agħżel PNG…',
  overlayOk:      'Overlay mgħabbi ✓',
  overlayNone:    'Għad m\'hemm l-ebda overlay',
  overlayBad:     'Ma stajtx niftaħ dan il-PNG.',
  overlayBadSize: (w, h) => `L-overlay irid ikun eżattament 1080×1350 (4:5). Dan huwa ${w}×${h}.`,
  zones:          'Kaxxi tat-test',
  zoneHint:       'Iġbed il-kaxxa fuq l-overlay biex tpoġġiha; iġbed l-irkejjen biex tbiddel id-daqs.',
  zoneDefault2:   'Kaxxa oħra',
  addZone:        '+ Kaxxa oħra',
  removeZone:     'Neħħi din il-kaxxa',
  zoneLabel:      'Isem tal-kaxxa',
  sample:         'Test ta\' prova',
  font:           'Font',
  color:          'Kulur',
  align:          'Alignment',
  valign:         'Vertical position',
  letters:        'Ittri',
  minSize:        'Min size (px)',
  maxSize:        'Max size (px)',
  maxLines:       'Max lines',
  lineHeight:     'Line height',
  shadow:         'Shadow ħafif wara t-test',
  box:            'Kaxxa fuq il-frame (x, y, width, height) f\'pixels',
  aligns:         { left: 'Xellug', center: 'Nofs', right: 'Lemin' },
  valigns:        { top: 'Fuq', middle: 'Nofs', bottom: 'Isfel' },
  cases:          { none: 'Kif inkiteb', upper: 'KOLLHA KBIRA', lower: 'kollha żgħar' },
  saveTemplate:   'Save template',
  cancel:         'Ikkanċella',
  saved:          'Template issejvjata.',
  saveFail:       'Ma stajtx insejvja t-template.',
  needTemplateName: 'Agħti isem lit-template.',
  needOverlay:    'Agħżel overlay PNG.',
};

// ── Murtali (Video → Murtali): fireworks cut from the sound and light, then a 9:16 Reel ─────
const fwCount = (n) => (n === 0 ? 'L-ebda murtal' : n === 1 ? 'murtal 1' : n <= 10 ? `${n} murtali` : `${n}-il murtal`);
export const FW = {
  title:          'Murtali',
  dropTitle:      "Waqqa' video tal-murtali hawn",
  dropHint:       'jew ikklikkja biex tagħżel · .mp4 .mov .m4v · il-ħoss u d-dawl jindikaw fejn qed jinfaqgħu',
  dropExplain:    "Il-programm isib il-murtali mill-ħoss u mid-dawl u jneħħi l-ħin mejjet bejniethom. Imbagħad tirrevedi, u tesporta video sħiħ 16:9 jew Reel 9:16 bi 6–7 murtali. Dejjem jibqa' l-ħoss tal-video; ma jiżdied l-ebda mużika.",
  badFormat:      'Dan mhux video li nista’ nuża (.mp4, .mov jew .m4v).',
  analysing:      'Qed naqra l-ħoss…',
  cancel:         'Ikkanċella',
  cancelled:      'Waqqaft l-analiżi.',
  back:           'Lura',
  analysis:       'Analiżi',
  headMeta:       (dur, n, kept) => `${dur} · ${fwCount(n)} · ${kept} nar`,
  keysHint:       'I/O ħdejn il-marka · J ngħaqqad · H aħbi · ? kollha',
  get keysAll() { return keys('I = bidu · O = tmiem (fuq it-timeline) · J = ngħaqqad max-murtal li jmiss · H = aħbi/erġa’ daħħal fil-video sħiħ · B = aqsam · R = Reel · ⌫ = neħħi · Shift + vleġeġ = murtal li jmiss · +/− = zoom · ⌘Z = ħassar'); },
  recent:         'Riċenti',
  recentClear:    'Ħassar kollox',
  recentConfirm:  'Żgur?',
  recentDelete:   (n) => `Ħassar il-proġett ${n}`,
  recentMeta:     (when, n) => `${when} · ${fwCount(n)}`,
  delete:         'Ħassar',
  findFile:       'Sib il-file…',
  missingFile:    'Il-video ma nstabx. Il-bidliet tiegħek għadhom miżmuma.',
  changed:        'Il-video nbidel minn mindu ssejvjat: qed naqra l-ħoss mill-ġdid.',
  sensitivity:    'Sensittività',
  sensitivityTip: 'Aktar għolja = isib aktar murtali (anke dgħajfin)',
  distance:       'Distanza',
  distanceTip:    'Il-ħoss jasal tard: kemm il-bogħod kont mill-murtali',
  distances:      { qrib: 'Qrib', medju: 'Medju', bogħod: 'Il-bogħod' },
  light:          'Dawl',
  lightTip:       'Il-ħoss jgħodd biss jekk kien hemm fjammata dawl ftit qabel (ir-riħ fuq il-mikrofonu m’għandux dawl). Itfih għal murtali tan-nhar.',
  lightNone:      'Dan il-proġett ma jinkludix id-dawl (il-video ma nqarax).',
  addLight:       'Qed naqra wkoll id-dawl tal-video (darba biss). Il-bidliet tiegħek jibqgħu.',
  export:         'Export',
  exportFull:     'Video sħiħ 16:9',
  exportReel:     'Reel 9:16',
  size1080:       'Żomm 1080p (fajl iżgħar)',
  playAll:        'Ara kollox',
  stopAll:        'Waqqaf',
  addClip:        'Żid clip',
  addClipSoon:    'Aktar minn clip wieħed għal kull proġett jiġi aktar tard.',
  items:          'Murtali',
  noItems:        'Ma nstab l-ebda murtal. Ibgħat is-sensittività ’l fuq jew immarka bl-idejn (I u O fuq it-timeline).',
  itemN:          (n) => `Murtal ${n}`,
  keep:           'Fil-video sħiħ (H)',
  forReel:        'Għar-Reel (R)',
  forReelOut:     'Neħħi mir-Reel (R)',
  keepOff:        'Aħbi mill-video sħiħ (H)',
  keepOn:         'Erġa’ daħħal fil-video sħiħ (H)',
  noneHere:       'M’hemmx murtal fejn qiegħed il-cursor.',
  hiddenNoReel:   'Dan il-murtal huwa moħbi mill-video sħiħ; erġa’ daħħlu (H) qabel ir-Reel.',
  reelOrder:      (n) => `Reel #${n}`,
  remove:         'Neħħi',
  split:          'Aqsam hawn (B)',
  join:           'Għaqqad mal-li jmiss (J)',
  markIn:         'Immarka l-bidu (I)',
  markOut:        'Immarka t-tmiem (O)',
  undo:           'Undo',
  redo:           'Redo',
  zoomIn:         'Zoom +',
  zoomOut:        'Zoom −',
  timelineLabel:  'Timeline tal-murtali',
  reelStrip:      'Reel',
  reelCount:      (n) => `Reel: ${n} / 6–7`,
  reelHint:       'Iġbed biex terġa’ torbotthom. 6–7 huwa l-aħjar, imma mhux obbligu.',
  reelEmpty:      'Poġġi l-cursor fuq murtal fit-timeline u agħfas R biex iżżidu mar-Reel. 6–7 huwa l-aħjar.',
  best7:          'Agħżel l-aqwa 7',
  sameForAll:     'L-istess għal kollha',
  notAimed:       'mhux immirat',
  cropHint:       'Iġbed it-tieqa 9:16 lemin jew xellug biex timmira.',
  summary:        (n, kept, total, reelN, reelDur) => `${fwCount(n)} · ${kept} minn ${total} · Reel: ${reelN} · ${reelDur}`,
  exporting:      'Qed nesporta…',
  exportDone:     (what) => `${what} lest.`,
  exportCancelled:'Waqqaft l-esportazzjoni.',
  needItems:      'Għażel mill-inqas murtal wieħed.',
  needReel:       'Agħżel mill-inqas murtal wieħed għar-Reel.',
  open:           'Iftaħ',
  saveFailed:     'Ma stajtx insejvja l-proġett.',
  jobName:        (n) => `Murtali · ${n}`,
};

// ── Isfond (Studio → Isfond): a photo cut out of its backdrop, the dust kept, saved as a new transparent PNG ─────
const isfRitratti = (n) => (n === 1 ? 'ritratt 1' : `${n} ritratti`);
export const ISF = {
  title:          'Isfond',
  dropTitle:      "Waqqa' ritratti hawn biex tneħħi l-isfond",
  dropHint:       'jew ikklikkja biex tagħżel (JPG, PNG, WEBP, TIFF). Ritratti RAW: l-ewwel Album.',
  explain:        'Jaqta’ s-suġġett mill-isfond u jżomm it-trab, iz-zokkor u l-ħabbiet żgħar bħala PNG trasparenti, biex tpoġġihom fuq kull kulur. Jaħdem l-aħjar fuq isfond wieħed ċar (eż. aħmar). Kull ritratt jagħti fajl ġdid maġenbu “… (bla isfond)”; l-oriġinali ma jmissux.',
  firstTime:      'L-ewwel darba jniżżel il-mudell tas-suġġett (179 MB, darba biss).',
  dust:           'Trab',
  dustTip:        '0 = is-suġġett biss. Aktar = iżomm ukoll ħabbiet iżgħar u dgħajfa. Jekk jidħol storbju mill-isfond, naqqas.',
  showOn:         'Fuq',
  backs:          { checker: 'Kwadri', white: 'Abjad', black: 'Iswed', blue: 'Blu' },
  queue:          'Ritratti',
  working:        'Qed jaħdem…',
  previewing:     'Qed nħejji l-preview…',
  noPreview:      'Għażel ritratt biex tarah mingħajr isfond.',
  previewFailed:  'Ma stajtx nagħmel il-preview',
  noBackdrop:     'Ma sibtx isfond ċar: inqata’ s-suġġett biss. Jaħdem l-aħjar fuq isfond wieħed ċar.',
  subjectOnly:    'Is-suġġett biss (trab 0).',
  save:           'Issejvja',
  saveAll:        (n) => `Issejvja kollha (${n})`,
  saved:          'Lest',
  failed:         'Falla',
  cancel:         'Ikkanċella',
  cancelled:      'Waqqaft.',
  remove:         'Neħħi',
  clear:          'Neħħi l-lesti',
  waiting:        'Għadu mhux issejvjat',
  get reveal() { return revealLabel(); },
  outputTip:      (name) => `Fajl ġdid: ${name}`,
  allDone:        (n) => `Isfond: ${isfRitratti(n)} issejvjati.`,
  someFailed:     (n) => `${n} ma ħadmux.`,
  unsupported:    (names) => `Dawn ma jistgħux jintużaw: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`,
  tooMany:        'Wisq fajls bl-istess isem “(bla isfond)”: neħħi xi wħud.',
  jobName:        (n) => `Isfond · ${n}`,
  get unavailable() { return `L-Isfond għadu mhux disponibbli ${isWindows() ? 'fuq Windows' : 'f’dan l-engine'}.`; },
  unavailableHint: 'It-traskrizzjoni u l-Murtali jibqgħu jaħdmu normali.',
  askAgain:       'Erġa’ staqsi l-engine',
  engineOld:      'Aġġorna l-engine (Settings → Aġġornamenti) biex tuża l-Isfond.',
};

// ── Awdjo (Video → Awdjo): speech cleaned by NVIDIA RE-USE, a new file next to the original ─────
const awFiles = (n) => (n === 1 ? 'fajl 1' : `${n} fajls`);
export const AW = {
  title:          'Awdjo',
  dropTitle:      "Waqqa' videos hawn biex tnaddaf il-vuċi",
  dropHint:       'jew ikklikkja biex tagħżel (MOV, MP4, MXF… jew awdjo biss)',
  get explain() { return `Jneħħi l-istorbju mill-vuċi fuq ${computer()}. Kull fajl jagħtik fajl ġdid maġenbu “… (nadif)”; l-oriġinali ma jmissux. Ħoss ġdid: MOV/MXF → PCM 24-bit · MP4/M4V → AAC 320 kbps · oħrajn → MOV.`; },
  step1:          '1 · L-ewwel darba: niżżel il-model (NVIDIA RE-USE, ~39 MB)',
  step2:          "2 · Waqqa' videos hawn",
  formats:        'Ħoss ġdid: MOV/MXF → PCM 24-bit · MP4/M4V → AAC 320 kbps · formati oħra → MOV b’PCM.',
  strength:       'Qawwa',
  strengthTip:    '100% = vuċi mnaddfa kollha. Inqas = taħlita mal-ħoss oriġinali.',
  modelTitle:     'Il-model tal-Awdjo (NVIDIA RE-USE, ~39 MB)',
  get modelNeed() { return `Irid jitniżżel darba waħda (jibqa’ fuq ${computer()}).`; },
  modelDownload:  'Niżżel il-model',
  modelDownloading: 'Qed jinżel il-model…',
  modelReady:     'Il-model huwa lest.',
  modelRemove:    'Neħħi l-model',
  modelRemoveAsk: 'Tneħħi l-model tal-Awdjo? Tista’ terġa’ tniżżlu.',
  modelDone:      'Il-model tniżżel.',
  modelFailed:    'Ma stajtx inniżżel il-model.',
  settingsRow:    'Awdjo model (NVIDIA RE-USE)',
  settingsMissing:'mhux imniżżel',
  settingsHelp:   'Jinżel mill-Awdjo (Video → Awdjo) jew minn hawn. Licenza: OpenMDW-1.1 (NVIDIA).',
  queue:          'Lista',
  start:          'Ibda',
  startN:         (n) => `Ibda (${awFiles(n)})`,
  cancel:         'Ikkanċella',
  cancelled:      'Waqqaft.',
  retry:          'Erġa’ pprova l-falliti',
  clear:          'Neħħi l-lesti',
  remove:         'Neħħi',
  waiting:        'Qed tistenna',
  running:        'Qed jaħdem',
  done:           'Lest',
  failed:         'Falla',
  get reveal() { return revealLabel(); },
  compare:        'Qabbel',
  compareStop:    'Waqqaf',
  compareBefore:  'Qabel…',
  compareAfter:   'Wara…',
  get compareFailed() { return `Ma stajtx indoqq il-preview f’dan il-fajl; iftaħu ${inFileManager()}.`; },
  outputTip:      (name, fmt) => `Fajl ġdid: ${name} · ${fmt}`,
  seconds:        (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`),
  summaryDone:    (n) => (n === 1 ? 'Fajl wieħed lest.' : `${n} fajls lesti.`),
  allDone:        (n) => `Awdjo: ${awFiles(n)} nadif.`,
  someFailed:     (n) => `${n} ma ħadmux.`,
  unsupported:    (names) => `Dawn ma jistgħux jintużaw: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`,
  needModel:      'Niżżel il-model l-ewwel.',
  noSound:        'Dan il-fajl m’għandux ħoss.',
  tooMany:        'Wisq fajls bl-istess isem “(nadif)”: neħħi xi wħud.',
  jobName:        (n) => `Awdjo · ${n}`,
  get unavailable() { return `Awdjo għadu mhux disponibbli ${isWindows() ? 'fuq Windows' : 'f’dan l-engine'}.`; },
  unavailableHint: 'It-traskrizzjoni u l-Murtali jibqgħu jaħdmu normali.',
  engineOld:      'Aġġorna l-engine (Settings → Aġġornamenti) biex tuża l-Awdjo.',
};

// Ordna (Studio → Ordna): footage → Main, Secondary and B-roll timelines for DaVinci Resolve.
const orClips = (n) => (n === 1 ? 'clip 1' : `${n} clips`);
export const OR = {
  title:        'Ordna',
  orderWarning: 'Iċċekkja l-ordni tal-clips skont in-numri tal-fajls.',
  unmatched: 'Mhux imqabbla',
  unmatchedHint: 'Dawn il-clips ma nstabux fil-ħoss: jidħlu fil-B-roll meta tesporta. Erġa’ pprova jekk trid.',
  exportUnmatched: n => `Clips li għadhom ma ġewx imfittxija fil-ħoss: ${n}. Jidħlu fil-B-roll. Tkompli?`,
  needSecondary: 'Il-clips kollha qegħdin fil-kamera ta’ referenza. Biex tqabbel il-ħoss, mexxi dawk tal-kameras l-oħra għal kamera oħra.',
  needSound: 'Agħżel kamera ta’ referenza li għandha clips bil-ħoss.',
  oldMatcher: 'Din il-verżjoni tal-engine ma tappoġġjax it-tqabbil bil-ħoss biss. Installa l-engine l-ġdida u erġa’ pprova.',
  syncMatched: 'ħoss ✓',
  cameras: 'Kameras',
  addCamera: 'Żid kamera',
  autoGroup: 'Iġbor awtomatikament',
  autoImport: 'Aqsam il-fajls il-ġodda skont il-kamera',
  needReference: 'Agħżel kamera ta’ referenza li fiha clips qabel tesporta.',
  binHint: 'Agħżel fejn se żżid il-fajls u liema kamera hija r-referenza. Iċċekkja l-clips qabel tqabbel il-ħoss.',
  importHere: 'Żid hawn',
  importingTo: 'Se jiżdiedu ma’',
  cameraName: 'Isem il-kamera',
  reference: 'Referenza',
  moveCamera: 'Mexxi għal kamera',
  syncNow: 'Qabbel bil-ħoss biss',
  retryAll: 'Erġa’ pprova kollha',
  retryOne: 'Erġa’ pprova',
  backFrame: 'Frame wieħed lura',
  forwardFrame: 'Frame wieħed ’il quddiem',
  manualPlacement: 'aġġustat bl-idejn',
  preview: 'Previżjoni tat-timeline',
  previewHint: 'Hawn jidhru l-Main u l-clips imqabbla bil-ħoss. Il-blu juri aġġustamenti bl-idejn.',
  overlapWarning: 'Xi clips fl-istess kamera jikkoinċidu. Iċċekkja f’liema kamera qegħdin.',
  dropTitle:    "Waqqa' l-footage kollu hawn",
  dropHint:     'videos jew folders sħaħ (MOV, MP4, MXF…), jew ikklikkja biex tagħżel',
  explain: 'Agħżel kamera għal kull grupp ta’ fajls. Tista’ tesporta timeline bil-kameras flimkien u oħra għall-B-roll.',
  pickFolder:   'Agħżel folder',
  pickFiles:    'Agħżel videos',
  analyse:      'Ordna',
  analyseN:     (n) => `Ordna (${orClips(n)})`,
  probing:      'Qed inkejjel il-clips…',
  syncing: 'Qed inqabbel il-ħoss mal-kamera ta’ referenza…',
  cancel:       'Ikkanċella',
  cancelled:    'Waqqaft.',
  clear:        'Ibda mill-ġdid',
  remove:       'Neħħi',
  unreadable:   (n) => `${n} ma setgħux jinqraw u tħallew barra.`,
  added:        (n) => `${orClips(n)} miżjuda.`,
  none:         'Ma sibt l-ebda video.',
  roleMain:     'Main',
  roleSecondary:'Secondary',
  roleBroll:    'B-roll',
  roleTip:      'Il-kamera kontinwa hija l-Main. Tista’ tbiddel is-sehem ta’ kull clip.',
  mainHint:     'Il-kamera kontinwa',
  secondaryHint: 'Il-kameras l-oħra, imqiegħda mal-Main',
  brollHint:    'Kollox il-bqija, wieħed wara l-ieħor',
  empty:        'Xejn hawn',
  count:        orClips,
  length:       (len) => `${len}`,
  syncFailed: 'It-tqabbil tal-ħoss ma tlestiex.',
  syncNone:     'bla ħoss',
  syncWait: 'Għadu ma ġiex ippruvat',
  report:       'Ikkopja rapport',
  reportTip:    'Ikkopja lista tal-clips bl-irwoli, il-ħinijiet u r-riżultati tal-ħoss, biex tibgħatha f\'każ ta\' problema.',
  reportDone:   'Ir-rapport ġie kkupjat.',
  resync:       'Qabbel il-ħoss mill-ġdid',
  resyncTip:    'Iqabbel il-ħoss tal-clips Secondary li għadhom ma tqabblux.',
  export:       'Ikteb għal DaVinci',
  exportTip: 'Ikteb Main + Secondary u B-roll għal DaVinci Resolve.',
  exportTitle:  'Ordna',
  exported:     (n) => `Ordna: ${n === 1 ? 'timeline waħda' : `${n} timelines`} miktuba.`,
  exportFailed: 'Ma stajtx nikteb il-fajls:',
  filesFolder:  'Il-fajls tal-clips għandhom jibqgħu fejn huma: id-DaVinci jaqrahom minn hemm.',
  notice: 'Il-ħoss biss jiddetermina fejn jitqiegħdu l-clips Secondary. Dawk mhux imqabbla ma jiġux esportati.',
  engineOld:    'Aġġorna l-engine (Settings → Aġġornamenti) biex tuża Ordna.',
  jobName:      'Ordna',
  summary:      (m, s, b, u) => `${m} Main · ${s} Secondary · ${u} mhux imqabbla · ${b} B-roll`,
};

// ── Server (Settings → Server; lib/server/) ─────────────────────────────────────────────────
// Maltese first draft; a native check will refine the wording later. The error sentences below
// cover the codes friendlyError() does not already turn into a plain Maltese sentence; anything
// else still goes through friendlyError() (see serverError).
export const SERVER = {
  title:        'Server',
  url_label:    'Indirizz tal-API',
  url_hint:     'Fejn jinsib is-server tal-Banditur. Default: https://api.stcatherineband.org.mt.',
  save_url:     'Issejvja',
  url_saved:    'L-indirizz issejvja.',
  url_unsafe:   'L-indirizz irid ikun https (http biss fuq dan il-kompjuter).',
  url_bad:      'Dan mhux indirizz validu (uża http:// jew https://).',

  signin_title: 'Dħul',
  username:     'Isem tal-utent',
  password:     'Password',
  code:         'Kodċe',
  code_hint:    'Sitt ċifri mill-app tat-two-factor.',
  signin:       'Idħol',
  tab_signin:   'Idħol',
  tab_signup:   'Kont ġdid',
  display_name: 'Isem li jidher',
  password_confirm: 'Erġa’ kteb il-password',
  signup:       'Oħloq il-kont',
  signing_up:   'Qed noħolqu…',
  signup_hint:  'It-talba tmur għand amministratur. Sakemm jittieħed approva ma tistax tidħol; jekk ma jiġix approvat fi 30 jum, it-talba tiskadi.',
  signup_rate:  'Wisq talbiet ġodda (massimu 5 f’siegħa). Erġa’ pprova aktar tard.',
  signup_check: 'Iċċekkja l-kamp(i) immarkati: isem tal-utent 3–40 karattru (ittri żgħar, ċifri, . _ -), password 12–256, u ż-żewġ passwords l-istess.',
  back_signin:  'Lura għad-dħul',
  signing_in:   'Qed nidħlu…',
  signout:      'Oħroġ',
  session_expired: 'Is-sessjoni skadiet. Idħol mill-ġdid.',

  signed_in_as: (name) => `Missejjħel bħala ${name}`,
  status_signed_in: 'Missejjħel',
  status_pending: 'Qed jitapprova',
  status_rejected: 'IRRIFJU',
  status_disabled: 'DIŻATTIVA',
  status_error: 'Żball',

  pending:      'Il-kont tiegħek qed jistenna approva minn amministratur (taħt Kontijiet fil-paġna tal-amministrazzjoni). L-ewwel darba li jitapprova, tista’ tidħol.',
  rejected:     'Il-kont tiegħek diġà irrifju. Ikkuntattjana biex tista’ tħelles.',
  disabled:     'Il-kont tiegħek diġà diżattiva. Ikkuntattjana biex jerġa’ jaħdem.',

  err: {
    two_factor_required: 'Dan il-kont għandu dħul bi żewġ fatturi. Daħħel is-sitt ċifri tal-app.',
    pending_approval:    'Il-kont tiegħek għadu ma tħallix jitapprova.',
    account_rejected:    'Il-kont tiegħek diġà irrifju.',
    account_disabled:    'Il-kont tiegħek diġà diżattiva.',
    locked:              'Wisq tentativi żbaljati. Il-kont ingħalaq ftit. Stenna u erġa’ pprova.',
    unauthorized:        'Isem tal-utent jew password żbaljat.',
    username_taken:      'Dan l-isem tal-utent diġà ittieħed. Agħżel ieħor.',
    signup_disabled:     'Il-ħolqien ta’ kontijiet ġodda mhux miftuħ bħalissa.',
    signup_full:         'Wisq talbiet ġodda qed jistennew. Erġa’ pprova aktar tard.',
    rate_limited:        'Wisq talbiet f’daqqa. Stenna ftit u erġa’ pprova.',
  },

  needs_update: (min) => `Dan is-server irid app verżjoni ${min} jew aktar. Aġġorna Banditur biex tkompli.`,
};

/** A Maltese sentence for a server failure: the code's own sentence when there is one,
 *  otherwise the existing friendlyError() (never a second formatter). */
export function serverError(err) {
  const code = err?.code ?? '';
  const raw = err?.message ?? (typeof err === 'string' ? err : '');
  const sentence = SERVER.err[code];
  return sentence ? sentence : friendlyError(raw);
}

// ── Posts upload (Views → Posts · fajl tal-post; lib/server/uploads.js) ──────────────────────
// Maltese first draft; a native check will refine the wording later. Upload failures go
// through serverError(); the sentences below are the happy path and the hint only.
export const POSTS_UPLOAD = {
  title:          'Fajl tal-post',
  url_placeholder: 'Link (id-Drive jew is-server)',
  name_label:     'Isem il-fajl',
  name_placeholder: 'Isem il-fajl',
  upload:         'Ibgħat fis-servar…',
  sending:        pct => `Qed ibgħat fis-servar… ${pct}%`,
  cancel:         'Ikkanċella',
  uploaded:       name => `Il-fajl "${name}" bgħat fis-servar; il-link tiegħu qiegħed fuq il-post.`,
  too_large:      'Il-fajl kbir wisq għall-upload mill-app (max 512 MB).',
  hint:           'Waqt li missejjħel, il-fajl tal-post jitbgħat lill-media library tas-server (l-immaġni tinbidel fi WebP) u l-indirizz lura jingħatah fuq il-post. Il-link imdabbul jibqa’ dejjem disponibbli.',
};

// ── Xogħol on the server (views/xoghol/server-store.js, board.svelte.js) ──────────────────────
// The sentences below cover what the server cannot hold (start dates, step dates, amounts) and the
// dead session. Errors themselves go through serverError() / friendlyError(), never a new formatter.
export const XOGHOL_SERVER = {
  session_expired: 'Il-missejjħel mal-server skadieta. Idħol mill-ġdid fis-Settings → Server.',
  local_start:     'Il-bidu tal-kompitu ma jissejvax fis-server — jibqa’ fuq dan il-kompjuter biss.',
  local_step:      'Id-dati tal-punti ma jissejvux fis-server — jibqgħu fuq dan il-kompjuter biss.',
  local_money:     'L-ammonti ma jissejvux fis-server — jibqgħu fuq dan il-kompjuter biss.',
};

// ── Kalendarju mas-server (Views → Kalendarju; kalendarju/server-store.js) ────────────────────
// Maltese first draft; a native check will refine the wording later. Load and save failures go
// through serverError() (see maltese() in calendar.svelte.js); the sentences below are the
// loading state, the signed-out hint and the two failures the codes do not cover.
export const KALENDARJU_SERVER = {
  loading:        'Qed jaqra l-kalendarju mas-server…',
  server_hint:    'Il-kalendarju mas-server',
  local_hint:     'Il-kalendarju fuq dan il-kompjuter (mhux missejjħel)',
  load_failed:    'Il-kalendarju mas-server ma setax jinqara.',
  save_failed:    'Issejvja mas-server falliet — il-lista ġiet aġġornata mill-ġdid.',
  conflict:       'Xi ħadd ieħor biddel l-istess ħaġa, u l-bidla tiegħek ma daħlitx. Jekk terġa’ tissejvja, tibqa’ tiegħek.',
  session_expired: 'Is-session intemmat. Idħol mill-ġdid f’Settings → Server.',
};

// ── Brand guide mas-server (Brand view, missejjħel; views/brand/server-brand.js) ───────────
export const BRAND_SERVER = {
  hint:        'Il-brand guide jingħad mis-server — dokument wieħed kondivis.',
  saved:       'Il-brand guide issejvja mas-server.',
  dropped:     (n) => `Tiżżamm, imma ${n === 1 ? 'voċi waħda' : `${n} voci`} ma ssetgħux jibgħatu (data mhux validu).`,
  stale:       'Il-brand guide mas-server nbidel minnha. L-editi ma daħlux — erġa’ bbiddel u issejvja.',
  load_failed: 'Ma stajtxinqra’ il-brand guide mas-server. Il-guide tal-kompjuter jibqa’ jidher.',
  notes_label: 'Noti',
  notes_hint:  'Test wieħed mas-server (daqsijiet, templates u ton ma jgħixux mas-server dan ir-round).',
  logos_hint:  'Is-server jaħżen logos bħala images mill-media library; hawn jidhru biss (label u noti). Biex tiżdied logo, uża l-media library.',
  updated:     (when) => `aġġornat ${when}`,
  sub_conflict: 'Dan il-brand nbidel minn xi ħadd ieħor jew l-isem diġà jintuża. L-editi ma daħlux — erġa’ bbiddel u issejvja.',
  subs_upload_failed: (n) => `${n === 1 ? 'Brand wieħed' : `${n} brands`} ta’ dan il-kompjuter ma tellax mas-server. Jerġa’ jiġi provat mal-istess sign-in.`,
};

// ── Watermark packs mas-server (Marki modal u Settings, missejjħel; views/marka/server-packs.js)
const packBytesLabel = (n) => {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)} KB`;
  if (v < 1024 * 1024 * 1024) return `${Math.round(v / (1024 * 1024))} MB`;
  return `${(v / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};
export const PACKS_SERVER = {
  list_title:   'Packs mas-server',
  add:          'Żid pack (zip)',
  add_hint:     'Il-pack huwa zip b’manifest.json (isem u verżjoni sħiħa). Kull upload jrid verżjoni aktar għolja tal-istess isem.',
  download:     'Niżżel',
  delete:       'Ħassar',
  confirm_delete: (name) => `Tħassar il-pack "${name}" mas-server?`,
  uploaded:     (name) => `Il-pack "${name}" tela’ mas-server.`,
  downloaded:   (name) => `Il-pack "${name}" inżel.`,
  deleted:      (name) => `Il-pack "${name}" tħassar mas-server.`,
  version_conflict: (name, version) => `Il-pack "${name}" diġà mas-server b’veżjoni ${version}. Sendej zip b’veżjoni aktar minn ${version}.`,
  load_failed:  'Ma stajtx niġbed il-lista tal-packs mas-server.',
  meta:         (version, files, bytes) => `Verżjoni ${version} · ${files} files · ${packBytesLabel(bytes)}`,
  empty:        'L-ebda pack mas-server għadu.',
};

// ── Stat tal-pubblikazzjoni (Settings → Server; display-only, views/settings/publish.js) ───
export const PUBLISH = {
  title:        'Pubblikazzjoni tal-websjt',
  refresh:      'Aġġorna l-istat',
  checking:     'Qed niċċekkja…',
  load_failed:  'Ma stajtxinqra’ l-istat tal-pubblikazzjoni.',
  state_idle:   'Lest — il-websjt jaqbel mal-kontenut.',
  state_building: 'Qed jibni…',
  state_failed: 'L-aġġorna tal-websjt rfallix.',
  pending_yes:  'Hemm bidliet fil-kontenut li ma daħlux fil-websjt.',
  pending_no:   'Il-websjt jaqbel mal-kontenut.',
  published:    (when) => `Pubblikat l-aħħar ${when}`,
  never:        'Ma pubblikat qatt.',
  display_only: 'Stat biss: dan is-screen ma jibni l-websjt mill-app.',
};


// ── Poste issa (Kalendarju; views/kalendarju/PostNowDialog.svelte) ───
export const POSTNOW = {
  title:       'Poste issa',
  signin:      'Il-post issejvjat. Biex tippubblika, idħol fis-server (Settings → Server).',
  intro:       'Agħżel fejn jitpoġġa dan il-post. Jitpoġġa minnufih.',
  none:        'M’hemm l-ebda kont imqabbad għal din il-pjattaforma. Qabbad wieħed f’Settings → Server → Kontijiet soċjali.',
  shared:      'Soċjetà',
  mine:        'tiegħi',
  web:         'Il-websajt u l-iskrins ma jitqiegħdux minn hawn.',
  drive:       'Il-fajl huwa link ta’ sharing (Drive, Dropbox…): Facebook, Instagram u TikTok ma jistgħux jniżżluh. Poġġi l-fajl fil-librerija tas-server (Posts → Fajl tal-post) u uża l-adirizz dirett tiegħu.',
  tiktok:      'TikTok: il-vidjo jintbagħat fid-drafts tat-TikTok tiegħek; inti tagħfas “Post” fl-app.',
  tiktok_video:'TikTok jeħtieġ vidjo.',
  publish:     'Ippubblika',
  close:       'Agħlaq',
  cancel:      'Ikkanċella',
  pick_one:    'Agħżel mill-inqas kont wieħed.',
  done:        (n) => (n === 1 ? 'Il-post ippubblikat.' : `Il-post ippubblikat f’${n} kontijiet.`),
  drafts:      'Il-vidjo qiegħed fid-drafts tat-TikTok.',
  failed:      (name, why) => `${name}: ${why}`,
  open:        'Iftaħ il-post',
  reauth:      'Dan il-kont jeħtieġ jiġi mqabbad mill-ġdid (Settings → Server).',
  platform:    { fb: 'Facebook', ig: 'Instagram', tt: 'TikTok' },
};

// ── Kontijiet soċjali (Settings → Server, signed in; views/settings/SocialCard.svelte) ───
export const SOCIAL = {
  title:        'Kontijiet soċjali',
  hint:         'Is-server iżomm it-tokens u jagħmel is-sign-in mal-pjattaforma. Il-kontijiet tas-Soċjetà huma konnessi mill-websajt tal-admin; dawk personali taqrahom int biss.',
  shared:       'Soċjetà (komuni)',
  mine:         'Il-kontijiet tiegħi',
  none_shared:  'Għad m’hemm l-ebda kont komuni konness.',
  none_mine:    'Għadek ma qabbadt l-ebda kont personali.',
  link_meta:    'Qabbad Facebook / Instagram',
  link_tiktok:  'Qabbad TikTok',
  waiting:      'Kompli fil-browser… nistennew li tispiċċa.',
  cancel:       'Ikkanċella',
  choose:       'Agħżel liema paġni tixtieq tuża',
  choose_save:  'Qabbad l-għażla',
  with_ig:      (u) => `Instagram: @${u}`,
  reauth:       'Jeħtieġ sign-in mill-ġdid',
  remove:       'Neħħi',
  remove_ask:   (n) => `Tneħħi “${n}” minn Banditur?`,
  removed:      'Il-kont tneħħa.',
  linked:       'Il-kont ġie konness.',
  failed:       'Ma sirx il-konnessjoni. Erġa’ pprova.',
  not_configured: 'Is-server għadu m’huwiex mibni biex jaqbad din il-pjattaforma (ara l-websajt tal-admin).',
  expired:      'Il-konnessjoni skadiet. Erġa’ ibda.',
  paste_title:  'Qabbad paġna ta’ Facebook u Instagram b’ċavetta',
  paste_open:   'Qabbad b’ċavetta (Meta)',
  paste_token:  'Iċ-ċavetta (access token)',
  paste_page:   'Page ID tal-paġna',
  paste_ig:     'Instagram ID (mhux obbligatorju)',
  paste_hint:   'Iċ-ċavetta titqiegħed darba biss: is-server jiċċekkjaha ma’ Meta, iżommha kriptata u ma jerġa’ jurihielek qatt. Ħalli l-Instagram ID vojt biex is-server isibu waħdu.',
  paste_save:   'Żid il-paġna',
  paste_bad:    'Iċċekkja ċ-ċavetta u n-numri tal-paġna.',
  paste_rejected: 'Meta ma aċċettatx iċ-ċavetta għal din il-paġna (żbaljata, skadiet, jew mhix manager tal-paġna).',
  paste_close:  'Ikkanċella',
  steps_title:  'Kif tikseb iċ-ċavetta ta’ Meta',
  steps: [
    'Mur fuq {apps} u oħloq app ta’ tip “Business” (jew uża dik li għandek). Taħt App roles → Roles żid lil kull persuna li se tqabbad paġna bħala Tester; hekk Meta ma teħtieġx reviżjoni.',
    'Iftaħ il-{explorer}, agħżel l-app tiegħek u ikklikkja “Generate Access Token”. Agħżel dawn il-permessi: pages_show_list, pages_manage_posts, pages_read_engagement, instagram_basic, instagram_content_publish. Ħu l-access token li jidher.',
    'Biex iċ-ċavetta ma tiskadix wara ftit sigħat, ippejstjaha fil-{debugger} u kklikkja “Extend Access Token”: tieħu ċavetta twila (madwar 60 jum). Is-server minnha jieħu ċ-ċavetta tal-paġna, li ma tiskadix.',
    'Il-Page ID: fl-Explorer ibgħat GET lil me/accounts; kull paġna tidher bl-“id” tagħha. L-Instagram ID (jekk tixtieq) issibu bi GET lil {page-id}?fields=instagram_business_account.',
    'Ippejstja ċ-ċavetta u l-Page ID hawn taħt u kklikkja “Żid il-paġna”. L-Instagram irid ikun kont professjonali imqabbad mal-paġna.',
    'TikTok: m’hemmx ċavetta li tista’ tippejstja. Uża “Qabbad TikTok”; il-vidjows jintbagħtu fid-drafts tat-TikTok tiegħek u inti tagħfas “Post” fl-app.',
  ],
  link_apps:     'Meta for Developers',
  link_explorer: 'Graph API Explorer',
  link_debugger: 'Access Token Tool',
  platform:     { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok' },
};

// ── Kont fuq is-server (Settings → Server, signed in; views/settings/AccountCard.svelte) ───
export const ACCOUNT = {
  password_title: 'Biddel il-password',
  current:        'Password attwali',
  next:           'Password ġdida (12 karattri jew aktar)',
  confirm:        'Erġa’ ikteb il-password ġdida',
  password_save:  'Ibdel il-password',
  password_saved: 'Il-password inbdlet.',
  password_wrong: 'Il-password attwali mhijiex korretta.',
  bad_current:    'Ikteb il-password attwali.',
  bad_next:       'Il-password ġdida trid tkun bejn 12 u 256 karattru, u differenti mill-attwali.',
  bad_confirm:    'Il-passwords ma jaqblux.',
  devices_title:  'Apparati miftuħa',
  devices_empty:  'Ebda apparat ma jidher.',
  refresh:        'Aġġorna',
  revoke:         'Irtira',
  revoke_confirm: (name) => `Irtira l-aċċess ta’ ${name}?`,
  revoked:        'L-aċċess inxeħet.',
  last_used:      (t) => `l-aħħar użu: ${t}`,
  server_title:   'Kontroll tas-server',
  check:          'Ittestja',
  check_ok:       (v) => `Is-server lest (verżjoni ${v || '?'}).`,
  check_failed:   'Is-server ma weġibx. Iċċekkja l-indirizz u l-konnessjoni.',
};

// ── Kopja d-data lokali għas-server (Settings → Server, signed in; views/settings/ImportCard.svelte) ───
export const IMPORT = {
  title:       'Kopja d-data lokali għas-server',
  help:        'Kopja waħda: id-data li hi fuq dan il-kompjuter titkopja fis-server. Id-data lokali ma titbiddilx.',
  cal_btn:     'Kopja l-kalendarju',
  boards_btn:  'Kopja l-boards',
  ask_cal:     'Il-kalendarju lokali (kampanji, avvenimenti, posts u to-dos) jitkopja fis-server. Tkompli?',
  ask_boards:  'Il-boards lokali (kolonni, kompiti u checklists) jitkopjaw fis-server. Tkompli?',
  go:          'Ikopja',
  done:        'Il-kopja saret.',
  too_many:    'Hemm wisq oġġetti f’kopja waħda. Ikkopja f’partijiet iżgħar.',
  result:      (r) => `Maħluq: ${r.created} · aġġornat: ${r.updated} · ma nbidilx xejn: ${r.unchanged}`,
  none:        'Ma hemm xejn x’tikkopja.',
};

// ── Kanal beta (Settings → Aġġornamenti; off by default) ───
export const BETA = {
  label:    'Irċievi beta-s (għal testijiet)',
  hint:     'Meta jkun imxegħel, l-app tfittex l-aġġornamenti tal-beta (il-pre-release). Meta jintfi, tara biss il-verżjonijiet stabbli.',
  on_note:  'Il-kanal beta hu imxegħel. Ara biss għal testijiet: ma jkunx hemm verżjoni stabbli aħjar minnha.',
};
