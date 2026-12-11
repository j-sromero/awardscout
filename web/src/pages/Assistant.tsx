import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles, Send, Square, Mic, MicOff, Volume2, VolumeX, Plus, MessageSquare, Pencil, Trash2, Copy, RotateCcw, Wrench, Check, AlertTriangle,
  PanelLeftClose, PanelLeftOpen, Cpu, Search as SearchIcon, User,
} from 'lucide-react';
import { get, del, patch, chatStream } from '../lib/api.ts';
import { useStore, useLocalStorage } from '../lib/store.tsx';
import { cls, relTime, fmtInt } from '../lib/format.ts';
import { Markdown, Segmented, Spinner, copyText } from '../components/ui.tsx';
import { WidgetView } from '../components/Widgets.tsx';
import { LIVE_PROGRAMMES, liveReady, useBaStatus } from '../components/BaLive.tsx';
import { quotaUsage } from '../../../server/quotaUsage.ts';
import type { ConversationSummary, Conversation, DisplayMessage, LiveProgramme, Widget } from '../lib/types.ts';

interface UiMessage extends Omit<DisplayMessage, 'widgets'> {
  widgets: Widget[];
  status?: string;
  tools?: { name: string; args: unknown; ok?: boolean }[];
  streaming?: boolean;
  replyLang?: 'en' | 'es';
}

const EXAMPLES = {
  en: [
    { label: 'Business to Asia', text: 'Business class from Madrid to Tokyo in March under 80k' },
    { label: 'Round trip', text: 'Round trip New York to Paris in business in June, 7 to 10 nights' },
    { label: 'Explore', text: 'Where can I fly from London in business next month?' },
    { label: 'Couple, nonstop', text: '2 seats in first from London to Dubai, nonstop only' },
    { label: 'Hotels', text: 'Hyatt hotels in Paris from April 10 to 14' },
    { label: 'Watch a route', text: 'Watch JFK to LHR in business under 60k' },
    { label: 'Programs', text: 'Tell me about Flying Blue' },
    { label: 'Avios chart', text: 'How many Avios from London to Tokyo in business?' },
  ],
  es: [
    { label: 'Business a Asia', text: 'Business de Madrid a Tokio en marzo por menos de 80k' },
    { label: 'Ida y vuelta', text: 'Ida y vuelta de Barcelona a Nueva York en business en junio, de 7 a 10 noches' },
    { label: 'Explorar', text: '¿A dónde puedo volar desde Madrid en business el mes que viene?' },
    { label: 'En pareja, directo', text: '2 plazas en primera de Londres a Dubái, solo directos' },
    { label: 'Hoteles', text: 'Hoteles Hyatt en París del 10 al 14 de abril' },
    { label: 'Vigilar ruta', text: 'Vigila MAD a Cancún en turista por menos de 30k' },
    { label: 'Programas', text: 'Háblame de Flying Blue' },
    { label: 'Tabla Avios', text: '¿Cuántos avios de Madrid a Nueva York en business?' },
  ],
};
const LIVE_EXAMPLE: Record<LiveProgramme, Record<'en' | 'es', { label: string; text: string }>> = {
  ba: {
    en: { label: 'Live on BA', text: 'Live BA seats London to Madrid next month' },
    es: { label: 'En vivo en BA', text: 'Plazas en vivo en BA de Madrid a Londres el mes que viene' },
  },
  iberia: {
    en: { label: 'Live on Iberia', text: 'Live Iberia seats Madrid to New York next month' },
    es: { label: 'En vivo en Iberia', text: 'Plazas en vivo en Iberia de Madrid a Nueva York el mes que viene' },
  },
};

type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null };

const stripMd = (s: string) => s.replace(/```[\s\S]*?```/g, '').replace(/[*_`#>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\n{2,}/g, '. ').slice(0, 1200);

export function AssistantPage() {
  const { t, lang, route, navigate, meta, quota, refreshQuota, pendingAsk, consumeAsk, toast } = useStore();
  const convId = route.path[0] === 'chat' ? route.path[1] ?? null : null;
  const [convs, setConvs] = useState<ConversationSummary[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingConv, setLoadingConv] = useState(false);
  const [engine, setEngine] = useLocalStorage<'auto' | 'offline' | 'llm'>('as.engine', 'auto');
  const [speak, setSpeak] = useLocalStorage('as.speak', false);
  const [deskSide, setDeskSide] = useLocalStorage('as.side', true);
  // On narrow screens the list is an overlay: start closed and don't persist it.
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 960px)').matches);
  const [mobileSide, setMobileSide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 960px)');
    const on = () => { setNarrow(mq.matches); setMobileSide(false); };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const sideOpen = narrow ? mobileSide : deskSide;
  const setSideOpen = narrow ? setMobileSide : setDeskSide;
  const [convFilter, setConvFilter] = useState('');
  const [listening, setListening] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const skipLoad = useRef<string | null>(null);
  const convRef = useRef<string | null>(convId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<SpeechRec | null>(null);

  const loadConvs = useCallback(() => get<ConversationSummary[]>('/conversations').then(setConvs).catch(() => undefined), []);
  useEffect(() => { loadConvs(); }, [loadConvs]);

  useEffect(() => {
    convRef.current = convId;
    if (convId && skipLoad.current === convId) return;
    abortRef.current?.abort();
    if (!convId) { setMessages([]); return; }
    setLoadingConv(true);
    get<Conversation>(`/conversations/${convId}`)
      .then((c) => setMessages(c.messages.map((m) => ({ ...m, widgets: m.widgets ?? [] }))))
      .catch(() => { toast(t('chat.notFound'), 'error'); navigate('/', true); })
      .finally(() => setLoadingConv(false));
  }, [convId, navigate, toast]);

  // Keep the view pinned to the bottom unless the user scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!messages.length) { el.scrollTop = 0; stick.current = true; }
    else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
  };

  const updateLast = (fn: (m: UiMessage) => UiMessage) => setMessages((ms) => (ms.length ? [...ms.slice(0, -1), fn(ms[ms.length - 1])] : ms));

  const send = useCallback(async (text: string) => {
    const msg = text.trim();
    if (!msg || busy) return;
    setInput('');
    setBusy(true);
    stick.current = true;
    const now = Date.now();
    setMessages((ms) => [
      ...ms,
      { id: `u${now}`, role: 'user', text: msg, widgets: [], at: now },
      { id: `a${now}`, role: 'assistant', text: '', widgets: [], at: now, streaming: true, status: t('chat.thinking'), tools: [] },
    ]);
    const ctl = new AbortController();
    abortRef.current = ctl;
    let finalText = '';
    let replyLang: 'en' | 'es' | undefined;
    try {
      for await (const ev of chatStream({ message: msg, conversationId: convRef.current, engine }, ctl.signal)) {
        switch (ev.type) {
          case 'conversation':
            if (ev.id !== convRef.current) {
              skipLoad.current = ev.id;
              convRef.current = ev.id;
              navigate(`/chat/${ev.id}`, true);
            }
            break;
          case 'status': updateLast((m) => ({ ...m, status: ev.text })); break;
          case 'text': finalText += ev.delta; updateLast((m) => ({ ...m, text: m.text + ev.delta })); break;
          case 'widget': updateLast((m) => ({ ...m, widgets: [...m.widgets, ev.widget] })); break;
          case 'tool':
            updateLast((m) => {
              const tools = [...(m.tools ?? [])];
              if (ev.ok !== undefined) {
                const i = tools.findLastIndex((x) => x.name === ev.name && x.ok === undefined);
                if (i >= 0) tools[i] = { ...tools[i], ok: ev.ok };
                else tools.push({ name: ev.name, args: ev.args, ok: ev.ok });
              } else tools.push({ name: ev.name, args: ev.args });
              return { ...m, tools };
            });
            break;
          case 'suggestions': updateLast((m) => ({ ...m, suggestions: ev.items })); break;
          case 'error': updateLast((m) => ({ ...m, error: ev.message })); break;
          case 'done': replyLang = ev.state?.lang; updateLast((m) => ({ ...m, engine: ev.engine, streaming: false, status: undefined, replyLang })); break;
        }
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') updateLast((m) => ({ ...m, text: m.text || '…', error: undefined }));
      else updateLast((m) => ({ ...m, error: (e as Error).message }));
    } finally {
      updateLast((m) => ({ ...m, streaming: false, status: undefined }));
      setBusy(false);
      abortRef.current = null;
      loadConvs();
      refreshQuota().catch(() => undefined);
      if (speak && finalText && 'speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(stripMd(finalText));
        u.lang = (replyLang ?? lang) === 'es' ? 'es-ES' : 'en-US';
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      }
      setTimeout(() => taRef.current?.focus(), 0);
    }
  }, [busy, engine, lang, loadConvs, navigate, refreshQuota, speak, t]);

  // Questions sent from the command palette or other pages.
  useEffect(() => {
    if (pendingAsk && !busy) {
      const q = consumeAsk();
      if (q) {
        // Palette questions always start a fresh conversation; the URL follows once the server assigns an id.
        if (convRef.current) { convRef.current = null; setMessages([]); }
        setTimeout(() => send(q), 0);
      }
    }
  }, [pendingAsk, busy, consumeAsk, send]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && !(e.target as HTMLElement)?.isContentEditable) { e.preventDefault(); taRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
  }, [input]);

  const newChat = () => {
    if (narrow) setMobileSide(false);
    abortRef.current?.abort();
    skipLoad.current = null;
    convRef.current = null;
    setMessages([]);
    navigate('/');
    setTimeout(() => taRef.current?.focus(), 0);
  };

  const toggleVoice = () => {
    if (listening) { recRef.current?.stop(); return; }
    const Ctor = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Ctor) { toast(t('chat.voiceUnsupported'), 'error'); return; }
    const rec: SpeechRec = new Ctor();
    rec.lang = lang === 'es' ? 'es-ES' : 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    let finalT = '';
    rec.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalT += r[0].transcript; else interim += r[0].transcript;
      }
      setInput((finalT + interim).trim());
    };
    rec.onerror = (e: any) => { if (e.error !== 'no-speech' && e.error !== 'aborted') toast(t('chat.voiceErr', { err: e.error }), 'error'); };
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      if (finalT.trim()) send(finalT.trim());
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const title = convs.find((c) => c.id === convId)?.title;
  const shownConvs = useMemo(() => convs.filter((c) => !convFilter || c.title.toLowerCase().includes(convFilter.toLowerCase())), [convs, convFilter]);
  const llmReady = !!meta?.llmReady;
  const ba = useBaStatus();
  const liveOn = LIVE_PROGRAMMES.filter((p) => liveReady(ba, p)).join(',');
  const examples = useMemo(() => [...EXAMPLES[lang], ...(liveOn ? liveOn.split(',') as LiveProgramme[] : []).map((p) => LIVE_EXAMPLE[p][lang])], [liveOn, lang]);
  const seats = quota.seats;
  const seatsUsage = quotaUsage(seats);

  return (
    <div className={cls('assistant', !sideOpen && 'side-closed')}>
      {narrow && sideOpen && <div className="conv-scrim" onClick={() => setMobileSide(false)} />}
      <aside className="conv-side">
        <div className="conv-side-head">
          <button className="btn btn-primary btn-block" onClick={newChat}><Plus size={16} />{t('chat.new')}</button>
        </div>
        <div className="conv-search"><SearchIcon size={14} /><input placeholder={t('common.filter')} value={convFilter} onChange={(e) => setConvFilter(e.target.value)} /></div>
        <div className="conv-list">
          {shownConvs.length === 0 && <div className="muted small pad">{t('chat.empty')}</div>}
          {shownConvs.map((c) => (
            <div key={c.id} className={cls('conv-item', c.id === convId && 'active')} onClick={() => { skipLoad.current = null; if (narrow) setMobileSide(false); navigate(`/chat/${c.id}`); }}>
              <MessageSquare size={14} className="conv-icon" />
              <div className="conv-main">
                <div className="conv-title" title={c.title}>{c.title}</div>
                <div className="conv-sub">{relTime(c.updatedAt, lang)} · {Math.ceil(c.count / 2)}</div>
              </div>
              <div className="conv-actions" onClick={(e) => e.stopPropagation()}>
                <button className="icon-btn" title={t('chat.rename')} onClick={async () => {
                  const v = prompt(t('chat.renamePrompt'), c.title);
                  if (v?.trim()) { await patch(`/conversations/${c.id}`, { title: v.trim() }); loadConvs(); }
                }}><Pencil size={13} /></button>
                <button className="icon-btn danger" title={t('common.delete')} onClick={async () => {
                  if (!confirm(t('chat.deleteConfirm'))) return;
                  await del(`/conversations/${c.id}`);
                  if (c.id === convId) newChat();
                  loadConvs();
                }}><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
        </div>
      </aside>

      <section className="chat">
        <div className="chat-head">
          <button className="icon-btn" onClick={() => setSideOpen(!sideOpen)} title={t('chat.conversations')}>{sideOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}</button>
          <div className="chat-title">{title ?? t('nav.assistant')}</div>
          <div className="spacer" />
          <span className={cls('engine-pill', llmReady ? 'on' : 'off')} title={llmReady ? t('header.llmOn') : t('header.llmOff')}>
            <Cpu size={13} />{llmReady ? `LLM · ${engine}` : t('chat.offlineAi')}
          </span>
        </div>

        <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
          {loadingConv && <div className="pad"><Spinner label={t('common.loading')} /></div>}
          {!loadingConv && messages.length === 0 && (
            <div className="chat-hero">
              <div className="hero-logo"><Sparkles size={30} /></div>
              <h1>{t('chat.hero')}</h1>
              <p className="muted">{t('chat.heroSub')}</p>
              <div className="hero-stats">
                {seats && <span className="chip chip-soft">⚡ {seatsUsage ? fmtInt(seatsUsage.used) : '—'} {t('header.callsUsed')}</span>}
                <span className={cls('chip chip-soft', llmReady && 'ok')}>{llmReady ? t('header.llmOn') : t('header.llmOff')}</span>
              </div>
              <div className="muted small hero-try">{t('chat.tryThese')}</div>
              <div className="examples">
                {examples.map((e) => (
                  <button key={e.text} className="example" onClick={() => send(e.text)}>
                    <Sparkles size={14} />
                    <span className="ex-label">{e.label}</span>
                    <span className="ex-text">{e.text}</span>
                  </button>
                ))}
              </div>
              {!llmReady && <div className="hint hero-hint">{t('chat.llmHint')} <a href="#/settings">{t('nav.settings')} →</a></div>}
            </div>
          )}
          {messages.map((m, idx) => (
            m.role === 'user' ? (
              <div key={m.id} className="msg msg-user">
                <div className="bubble">{m.text}</div>
                <div className="avatar avatar-user"><User size={15} /></div>
              </div>
            ) : (
              <div key={m.id} className="msg msg-assistant">
                <div className="avatar avatar-ai"><Sparkles size={15} /></div>
                <div className="msg-body">
                  {m.tools && m.tools.length > 0 && (
                    <div className="tool-chips">
                      {m.tools.map((tool, i) => (
                        <span key={i} className={cls('tool-chip', tool.ok === true && 'ok', tool.ok === false && 'fail')} title={JSON.stringify(tool.args, null, 1)?.slice(0, 600)}>
                          {tool.ok === undefined ? <Spinner size={11} /> : tool.ok ? <Check size={11} /> : <AlertTriangle size={11} />}
                          <Wrench size={11} />{tool.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.text && <Markdown text={m.text} />}
                  {m.streaming && m.status && <div className="status-line"><Spinner size={13} />{m.status}</div>}
                  {m.widgets.map((w, i) => <WidgetView key={i} widget={w} onAsk={send} />)}
                  {m.error && <div className="error-box"><AlertTriangle size={14} /> {m.error}</div>}
                  {!m.streaming && m.suggestions && m.suggestions.length > 0 && idx === messages.length - 1 && (
                    <div className="suggestions">
                      {m.suggestions.map((s) => <button key={s} className="suggestion" onClick={() => send(s)}>{s}</button>)}
                    </div>
                  )}
                  {!m.streaming && (
                    <div className="msg-foot">
                      {m.engine && <span className={cls('engine-tag', m.engine)}>{m.engine === 'llm' ? 'LLM' : 'offline'}</span>}
                      <span>{relTime(m.at, lang)}</span>
                      {m.text && <button className="icon-btn" title={t('common.copy')} aria-label={t('common.copy')} onClick={async () => { await copyText(m.text); toast(t('common.copied'), 'success'); }}><Copy size={12} /></button>}
                      {idx === messages.length - 1 && lastUser && <button className="icon-btn" title={t('common.retry')} onClick={() => send(lastUser.text)}><RotateCcw size={12} /></button>}
                    </div>
                  )}
                </div>
              </div>
            )
          ))}
        </div>

        <div className="composer">
          <div className={cls('composer-box', listening && 'listening')}>
            <textarea ref={taRef} rows={1} value={input} autoFocus placeholder={listening ? t('chat.listening') : t('chat.placeholder')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); }
                else if (e.key === 'ArrowUp' && !input && lastUser) { e.preventDefault(); setInput(lastUser.text); }
              }} />
            <div className="composer-actions">
              <button className={cls('icon-btn', listening && 'rec')} title={t('chat.voice')} onClick={toggleVoice}>{listening ? <MicOff size={18} /> : <Mic size={18} />}</button>
              <button className={cls('icon-btn', speak && 'on')} title={t('chat.speak')} onClick={() => { setSpeak(!speak); if (speak) speechSynthesis?.cancel(); }}>{speak ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>
              <Segmented size="sm" value={engine} onChange={setEngine} items={[
                { value: 'auto', label: t('chat.engine.auto') },
                { value: 'offline', label: t('chat.engine.offline') },
                { value: 'llm', label: t('chat.engine.llm'), disabled: !llmReady, title: llmReady ? undefined : t('header.llmOff') },
              ]} />
              <div className="spacer" />
              {busy
                ? <button className="btn btn-danger" onClick={() => abortRef.current?.abort()}><Square size={14} />{t('chat.stop')}</button>
                : <button className="btn btn-primary" disabled={!input.trim()} onClick={() => send(input)}><Send size={15} />{t('chat.send')}</button>}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
