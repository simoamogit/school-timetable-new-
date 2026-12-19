import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import api, { API_BASE_URL } from '../api/index.js';
import { clearTimetableCache } from '../utils/cache.js';
import { streamAssistantChat } from '../utils/sseStream.js';
import MarkdownMessage from './MarkdownMessage.jsx';
import { EASE_OUT, ModalOverlay, ModalPanel, SPRING_SNAPPY, SPRING_SOFT } from './motion.jsx';
import {
  MAX_AI_IMAGES,
  formatTranscriptAppend,
  getSpeechRecognitionCtor,
  processImageFile,
} from '../utils/imageAttachment.js';
import {
  clampFloatingPosition,
  getDefaultPipPosition,
  getPipDimensions,
} from '../utils/floatingPosition.js';
import {
  deriveChatTitle,
  formatChatTimestamp,
  generateChatId,
  legacySessionChatKey,
  readActiveChatId,
  readDraftForChat,
  readSavedChats,
  sanitizeMessagesForStorage,
  upsertChatInList,
  writeActiveChatId,
  writeDraftForChat,
  writeSavedChats,
} from '../utils/assistantStorage.js';

const STARTER_PROMPTS = [
  'Quanto mi serve per arrivare a 6 in Matematica?',
  'Aggiungi una verifica di Storia per venerdì',
  'Sposta o modifica un compito esistente',
  'Registra un ritardo di oggi alle 1ª ora',
];

function initAssistantState(username) {
  let saved = readSavedChats(username);

  if (saved.length === 0 && typeof sessionStorage !== 'undefined') {
    try {
      const legacyRaw = sessionStorage.getItem(legacySessionChatKey(username));
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        const clean = sanitizeMessagesForStorage(parsed);
        if (clean.length > 0) {
          const migrated = {
            id: generateChatId(),
            title: deriveChatTitle(clean),
            messages: clean,
            updatedAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          };
          saved = [migrated];
          writeSavedChats(username, saved);
          writeActiveChatId(username, migrated.id);
        }
        sessionStorage.removeItem(legacySessionChatKey(username));
      }
    } catch {
      // ignore legacy migration error
    }
  }

  const storedActive = readActiveChatId(username);
  const matched = storedActive ? saved.find(c => c.id === storedActive) : null;
  const activeId = matched ? matched.id : null;
  if (!matched && storedActive) {
    writeActiveChatId(username, null);
  }

  return {
    savedChats: saved,
    activeChatId: activeId,
    messages: matched ? matched.messages : [],
    draft: readDraftForChat(username, activeId),
  };
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  if (!value) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function AssistantModal({
  username,
  mode: controlledMode,
  onModeChange,
  onClose,
  onApplyBundle,
  onUndoSnapshot,
}) {
  const [internalMode, setInternalMode] = useState('modal');
  const mode = controlledMode || internalMode;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const setMode = (nextMode) => {
    if (onModeChange) {
      onModeChange(nextMode);
    } else {
      setInternalMode(nextMode);
    }
    if (nextMode !== 'minimized') {
      setUnreadReply(false);
    }
  };

  const initialRef = useRef(null);
  if (!initialRef.current) {
    initialRef.current = initAssistantState(username);
  }

  const [savedChats, setSavedChats] = useState(() => initialRef.current.savedChats);
  const [activeChatId, setActiveChatId] = useState(() => initialRef.current.activeChatId);
  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;

  const [messages, setMessages] = useState(() => initialRef.current.messages);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const [input, setInput] = useState(() => initialRef.current.draft);
  const [pendingImages, setPendingImages] = useState([]);
  const [processingImage, setProcessingImage] = useState(false);
  const [listening, setListening] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [undoingMsgId, setUndoingMsgId] = useState(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusLabel, setStatusLabel] = useState('Sto pensando...');
  const [error, setError] = useState('');
  const [unreadReply, setUnreadReply] = useState(false);

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  const pipRect = getPipDimensions({
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  });
  const [pipPos, setPipPos] = useState(() =>
    getDefaultPipPosition({
      ...getPipDimensions({
        viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440,
        viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 900,
      }),
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440,
      viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 900,
    })
  );
  const [dragging, setDragging] = useState(false);

  const listEndRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const abortRef = useRef(null);
  const speechRecRef = useRef(null);
  const baseDraftBeforeSpeechRef = useRef('');
  const copyTimerRef = useRef(null);

  useEffect(() => {
    const onResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ width: vw, height: vh });
      const rect = getPipDimensions({ viewportWidth: vw, viewportHeight: vh });
      setPipPos(prev =>
        clampFloatingPosition({
          x: prev.x,
          y: prev.y,
          width: rect.width,
          height: rect.height,
          viewportWidth: vw,
          viewportHeight: vh,
        })
      );
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load saved chats from server and merge cleanly with local cache
  useEffect(() => {
    let cancelled = false;
    api.get('/ai/chats')
      .then(res => {
        if (cancelled) return;
        const remote = Array.isArray(res.data?.chats) ? res.data.chats : [];
        if (remote.length === 0) return;

        setSavedChats(prev => {
          const map = new Map();
          for (const item of remote) {
            if (item?.id) map.set(item.id, item);
          }
          for (const localItem of prev) {
            if (!localItem?.id) continue;
            const existing = map.get(localItem.id);
            if (!existing) {
              map.set(localItem.id, localItem);
            } else {
              const localTs = new Date(localItem.updatedAt || 0).getTime();
              const remoteTs = new Date(existing.updatedAt || 0).getTime();
              if (localTs > remoteTs) {
                map.set(localItem.id, localItem);
              }
            }
          }
          const merged = [...map.values()]
            .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
            .slice(0, 40);
          writeSavedChats(username, merged);
          return merged;
        });
      })
      .catch(() => {
        // Keep local cache silently if offline or mocked
      });
    return () => {
      cancelled = true;
    };
  }, [username]);

  useEffect(() => {
    if (mode !== 'minimized' && !menuOpen) {
      listEndRef.current?.scrollIntoView({ behavior: busy ? 'auto' : 'smooth' });
    }
  }, [messages, busy, error, mode, menuOpen]);

  const stopVoiceInput = () => {
    const rec = speechRecRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // ignore already stopped
      }
      speechRecRef.current = null;
    }
    setListening(false);
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopVoiceInput();
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const persistConversation = (chatId, threadMessages, { syncServer = true } = {}) => {
    const clean = sanitizeMessagesForStorage(threadMessages);
    if (!chatId || clean.length === 0) return;

    const title = deriveChatTitle(clean) === 'Nuova chat' && clean.some(m => m.imageCount)
      ? 'Foto allegata'
      : deriveChatTitle(clean);
    const nowIso = new Date().toISOString();

    setSavedChats(prev => {
      const existing = prev.find(c => c.id === chatId);
      const nextList = upsertChatInList(prev, {
        id: chatId,
        title,
        messages: clean,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      });
      writeSavedChats(username, nextList);
      return nextList;
    });

    if (syncServer) {
      api.put(`/ai/chats/${encodeURIComponent(chatId)}`, { title, messages: clean }).catch(() => {});
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
  };

  const handleClose = () => {
    abortRef.current?.abort();
    stopVoiceInput();
    onClose?.();
  };

  const handleInputChange = (e) => {
    const nextVal = e.target.value;
    setInput(nextVal);
    writeDraftForChat(username, activeChatIdRef.current, nextVal);
  };

  const addImageFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return;
    const remainingSlots = MAX_AI_IMAGES - pendingImages.length;
    if (remainingSlots <= 0) {
      setError(`Puoi allegare massimo ${MAX_AI_IMAGES} immagini per messaggio.`);
      return;
    }

    setError('');
    setProcessingImage(true);
    try {
      const processed = [];
      for (const file of files.slice(0, remainingSlots)) {
        const img = await processImageFile(file);
        processed.push(img);
      }
      if (processed.length > 0) {
        setPendingImages(prev => [...prev, ...processed].slice(0, MAX_AI_IMAGES));
      }
      if (files.length > remainingSlots) {
        setError(`Puoi allegare massimo ${MAX_AI_IMAGES} immagini per messaggio.`);
      }
    } catch (err) {
      setError(err?.message || 'Impossibile caricare l’immagine selezionata.');
    } finally {
      setProcessingImage(false);
    }
  };

  const handleFileInputChange = async (e) => {
    const files = e.target.files;
    await addImageFiles(files);
    e.target.value = '';
  };

  const handlePaste = async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgFiles = items
      .filter(it => it.kind === 'file' && String(it.type || '').startsWith('image/'))
      .map(it => it.getAsFile())
      .filter(Boolean);
    if (imgFiles.length > 0) {
      e.preventDefault();
      await addImageFiles(imgFiles);
    }
  };

  const removePendingImage = (imgId) => {
    setPendingImages(prev => prev.filter(img => img.id !== imgId));
  };

  const toggleVoiceInput = () => {
    if (busy) return;
    if (listening) {
      stopVoiceInput();
      return;
    }
    const SpeechRec = getSpeechRecognitionCtor();
    if (!SpeechRec) {
      setError('Dettatura vocale non supportata su questo browser (usa Chrome, Edge o Safari).');
      return;
    }

    setError('');
    const rec = new SpeechRec();
    rec.lang = 'it-IT';
    rec.interimResults = true;
    rec.continuous = false;
    baseDraftBeforeSpeechRef.current = input;

    rec.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += `${event.results[i][0]?.transcript || ''} `;
      }
      const nextText = formatTranscriptAppend(baseDraftBeforeSpeechRef.current, transcript);
      setInput(nextText);
      writeDraftForChat(username, activeChatIdRef.current, nextText);
    };

    rec.onerror = (event) => {
      const code = event?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setError('Permesso microfono negato dal browser.');
      } else if (code !== 'aborted' && code !== 'no-speech') {
        setError('Impossibile completare la dettatura vocale.');
      }
      setListening(false);
      speechRecRef.current = null;
    };

    rec.onend = () => {
      setListening(false);
      speechRecRef.current = null;
    };

    speechRecRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
      speechRecRef.current = null;
      setError('Impossibile avviare il microfono.');
    }
  };

  const handleCopyMessage = async (msg) => {
    const ok = await copyTextToClipboard(msg?.text || '');
    if (!ok) {
      setError('Impossibile copiare negli appunti.');
      return;
    }
    setCopiedMsgId(msg.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedMsgId(null), 2000);
  };

  const handleUndoMessage = async (msg) => {
    if (!msg?.undoSnapshot || !onUndoSnapshot || undoingMsgId || busy) return;
    setUndoingMsgId(msg.id);
    setError('');
    try {
      const ok = await onUndoSnapshot(msg.undoSnapshot);
      if (ok) {
        setMessages(prev =>
          prev.map(m =>
            m.id === msg.id
              ? { ...m, undone: true, undoSnapshot: undefined }
              : m
          )
        );
      }
    } catch (err) {
      setError(err?.response?.data?.error || 'Impossibile annullare le modifiche.');
    } finally {
      setUndoingMsgId(null);
    }
  };

  const startNewChat = () => {
    if (busy) return;
    stopVoiceInput();
    setActiveChatId(null);
    activeChatIdRef.current = null;
    writeActiveChatId(username, null);
    setMessages([]);
    setPendingImages([]);
    setError('');
    setUnreadReply(false);
    setMenuOpen(false);
    setInput(readDraftForChat(username, null));
    setTimeout(() => inputRef.current?.focus(), 20);
  };

  const selectChat = (chat) => {
    if (busy || !chat?.id) return;
    stopVoiceInput();
    setActiveChatId(chat.id);
    activeChatIdRef.current = chat.id;
    writeActiveChatId(username, chat.id);
    setMessages(sanitizeMessagesForStorage(chat.messages));
    setPendingImages([]);
    setError('');
    setUnreadReply(false);
    setMenuOpen(false);
    setInput(readDraftForChat(username, chat.id));
    setTimeout(() => inputRef.current?.focus(), 20);
  };

  const deleteSavedChat = (chatId, e) => {
    e?.stopPropagation?.();
    if (busy || !chatId) return;

    setSavedChats(prev => {
      const filtered = prev.filter(c => c.id !== chatId);
      writeSavedChats(username, filtered);
      return filtered;
    });
    writeDraftForChat(username, chatId, '');
    api.delete(`/ai/chats/${encodeURIComponent(chatId)}`).catch(() => {});

    if (activeChatIdRef.current === chatId) {
      setActiveChatId(null);
      activeChatIdRef.current = null;
      writeActiveChatId(username, null);
      setMessages([]);
      setError('');
      setInput(readDraftForChat(username, null));
    }
  };

  const sendMessage = async (textOverride = null, { retryMsgId = null } = {}) => {
    stopVoiceInput();
    const rawText = String(textOverride !== null ? textOverride : input).trim();
    const attachedImages = textOverride === null ? pendingImages : [];
    if ((!rawText && attachedImages.length === 0) || busy || processingImage) return;

    const sourceDraftChatId = activeChatIdRef.current;
    let targetChatId = activeChatIdRef.current;
    if (!targetChatId) {
      targetChatId = generateChatId();
      setActiveChatId(targetChatId);
      activeChatIdRef.current = targetChatId;
      writeActiveChatId(username, targetChatId);
    }

    let baseMessages = messagesRef.current.filter(m => !m.streaming);
    let reuseUserMsg = null;
    if (retryMsgId) {
      const errIdx = baseMessages.findIndex(m => m.id === retryMsgId);
      if (errIdx >= 0) {
        if (errIdx > 0 && baseMessages[errIdx - 1]?.role === 'user' && baseMessages[errIdx - 1]?.text === rawText) {
          reuseUserMsg = baseMessages[errIdx - 1];
          baseMessages = baseMessages.slice(0, errIdx - 1);
        } else {
          baseMessages = baseMessages.filter(m => m.id !== retryMsgId);
        }
      }
    }

    const historyForApi = baseMessages
      .filter(m => (m.role === 'user' || m.role === 'assistant') && m.text && !m.isError)
      .slice(-10)
      .map(m => ({ role: m.role, text: m.text }));

    const now = Date.now();
    const userMsgId = reuseUserMsg?.id || `${now}-u`;
    const assistantMsgId = `${now}-a`;
    const userMsg = reuseUserMsg || {
      id: userMsgId,
      role: 'user',
      text: rawText,
      ...(attachedImages.length > 0
        ? {
            imageCount: attachedImages.length,
            imagePreviews: attachedImages.map(img => img.previewUrl),
          }
        : {}),
    };

    const nextMessages = [
      ...baseMessages,
      userMsg,
      {
        id: assistantMsgId,
        role: 'assistant',
        text: '',
        thinkingText: '',
        actions: [],
        streaming: true,
      },
    ];
    setMessages(nextMessages);
    persistConversation(targetChatId, [...baseMessages, userMsg], { syncServer: false });

    if (textOverride === null) {
      setInput('');
      setPendingImages([]);
      writeDraftForChat(username, sourceDraftChatId, '');
    }
    setMenuOpen(false);
    setError('');
    setUnreadReply(false);
    setBusy(true);
    setStatusLabel(attachedImages.length > 0 ? 'Analizzo l’immagine...' : 'Sto pensando...');

    const controller = new AbortController();
    abortRef.current = controller;

    let accText = '';
    let accThinking = '';
    const accActions = [];
    let settledDone = false;

    try {
      const token = localStorage.getItem('token');
      await streamAssistantChat({
        baseUrl: API_BASE_URL,
        token,
        message: rawText,
        images: attachedImages,
        history: historyForApi,
        signal: controller.signal,
        onUnauthorized: () => {
          if (localStorage.getItem('token')) {
            localStorage.removeItem('token');
            clearTimetableCache();
            window.location.reload();
          }
        },
        onEvent: (evt) => {
          if (evt.event === 'status') {
            if (evt.data?.label) setStatusLabel(evt.data.label);
            return;
          }
          if (evt.event === 'thinking') {
            const chunk = String(evt.data?.delta || '');
            if (!chunk) return;
            accThinking += chunk;
            setMessages(prev =>
              prev.map(m =>
                m.id === assistantMsgId
                  ? { ...m, thinkingText: (m.thinkingText || '') + chunk }
                  : m
              )
            );
            return;
          }
          if (evt.event === 'delta') {
            const chunk = String(evt.data?.delta || '');
            if (!chunk) return;
            accText += chunk;
            setStatusLabel('Sta scrivendo...');
            setMessages(prev =>
              prev.map(m =>
                m.id === assistantMsgId
                  ? { ...m, text: (m.text || '') + chunk }
                  : m
              )
            );
            return;
          }
          if (evt.event === 'action') {
            const summary = String(evt.data?.summary || '').trim();
            if (!summary) return;
            if (!accActions.includes(summary)) accActions.push(summary);
            setMessages(prev =>
              prev.map(m =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      actions: m.actions?.includes(summary)
                        ? m.actions
                        : [...(m.actions || []), summary],
                    }
                  : m
              )
            );
            return;
          }
          if (evt.event === 'done') {
            settledDone = true;
            const {
              reply,
              actions = [],
              mutated = false,
              timetableData = null,
              undoSnapshot = null,
            } = evt.data || {};
            if (mutated && timetableData && onApplyBundle) {
              onApplyBundle(timetableData, undoSnapshot);
            }
            const finalActions = Array.isArray(actions) && actions.length > 0 ? actions : accActions;
            const completed = [
              ...baseMessages,
              userMsg,
              {
                id: assistantMsgId,
                role: 'assistant',
                text: String(reply || accText || 'Fatto.'),
                ...(accThinking ? { thinkingText: accThinking } : {}),
                actions: finalActions,
                ...(mutated && undoSnapshot ? { undoSnapshot } : {}),
                streaming: false,
              },
            ];
            setMessages(completed);
            persistConversation(targetChatId, completed, { syncServer: true });
            if (modeRef.current === 'minimized') {
              setUnreadReply(true);
            }
          }
        },
      });
      if (!settledDone) {
        const fallbackMsg = accText || accActions.length > 0
          ? {
              id: assistantMsgId,
              role: 'assistant',
              text: accText || accActions.join(' · '),
              ...(accThinking ? { thinkingText: accThinking } : {}),
              actions: accActions,
              streaming: false,
            }
          : {
              id: assistantMsgId,
              role: 'assistant',
              isError: true,
              retryText: rawText,
              text: 'Connessione interrotta prima di ricevere una risposta. Riprova.',
              streaming: false,
            };
        const fallbackCompleted = [...baseMessages, userMsg, fallbackMsg];
        setMessages(fallbackCompleted);
        persistConversation(targetChatId, fallbackCompleted, { syncServer: true });
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        const abortedText = accText ? `${accText}\n\n(Generazione interrotta)` : 'Generazione interrotta.';
        const completed = [
          ...baseMessages,
          userMsg,
          {
            id: assistantMsgId,
            role: 'assistant',
            text: abortedText,
            ...(accThinking ? { thinkingText: accThinking } : {}),
            actions: accActions,
            ...(!accText && accActions.length === 0 ? { isError: true, retryText: rawText } : {}),
            streaming: false,
          },
        ];
        setMessages(completed);
        persistConversation(targetChatId, completed, { syncServer: true });
      } else {
        const errText = err?.message || 'Impossibile contattare l’assistente AI.';
        const completed = [
          ...baseMessages,
          userMsg,
          accText || accActions.length > 0
            ? {
                id: assistantMsgId,
                role: 'assistant',
                text: accText || accActions.join(' · '),
                ...(accThinking ? { thinkingText: accThinking } : {}),
                actions: accActions,
                streaming: false,
              }
            : {
                id: assistantMsgId,
                role: 'assistant',
                isError: true,
                retryText: rawText,
                text: errText,
                streaming: false,
              },
        ];
        setMessages(completed);
        persistConversation(targetChatId, completed, { syncServer: true });
        if (accText || accActions.length > 0) {
          setError(errText);
        }
        if (modeRef.current === 'minimized') {
          setUnreadReply(true);
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setMessages(prev => prev.map(m => (m.streaming ? { ...m, streaming: false } : m)));
      setBusy(false);
      if (modeRef.current !== 'minimized' && !menuOpen) {
        setTimeout(() => inputRef.current?.focus(), 20);
      }
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handlePipDragStart = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('button')) return;
    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const originX = pipPos.x;
    const originY = pipPos.y;
    setDragging(true);

    const onMove = (moveEvt) => {
      const next = clampFloatingPosition({
        x: originX + (moveEvt.clientX - startX),
        y: originY + (moveEvt.clientY - startY),
        width: pipRect.width,
        height: pipRect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      setPipPos(next);
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const enterPip = () => {
    const nextDim = getPipDimensions({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    setPipPos(prev =>
      clampFloatingPosition({
        x: prev.x || window.innerWidth - nextDim.width - 16,
        y: prev.y || window.innerHeight - nextDim.height - 80,
        width: nextDim.width,
        height: nextDim.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      })
    );
    setMode('pip');
  };

  const renderHistoryDrawer = (compact = false) => (
    <AnimatePresence>
      {menuOpen && (
        <motion.div
          key="assistant-history"
          data-testid="assistant-history-drawer"
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -14 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
          className="absolute inset-0 z-20 bg-surface-container-lowest flex flex-col overflow-hidden"
        >
        <div
          className={`flex items-center justify-between gap-2 ${
            compact ? 'px-3 py-2.5' : 'px-4 sm:px-5 py-3'
          } border-b border-outline-variant/70 bg-surface-container-low/70 shrink-0`}
        >
          <div className="min-w-0">
            <div className="font-display font-bold text-xs sm:text-sm text-on-surface leading-tight">
              Chat salvate
            </div>
            <div className="text-[11px] text-on-surface-variant">
              {savedChats.length} {savedChats.length === 1 ? 'conversazione' : 'conversazioni'}
            </div>
          </div>

          <button
            type="button"
            onClick={startNewChat}
            disabled={busy}
            data-testid="assistant-new-chat-btn"
            className="btn-primary px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-xl shrink-0"
          >
            <span className="icon text-[16px]">add</span>
            Nuova chat
          </button>
        </div>

        <div className={`flex-1 min-h-0 overflow-y-auto ${compact ? 'p-2.5 space-y-1.5' : 'p-3 sm:p-4 space-y-2'}`}>
          {savedChats.length === 0 ? (
            <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-4 gap-2">
              <div className="w-10 h-10 rounded-2xl bg-surface-container text-on-surface-variant flex items-center justify-center">
                <span className="icon text-[20px]">forum</span>
              </div>
              <p className="text-xs sm:text-sm text-on-surface-variant max-w-xs leading-relaxed">
                Nessuna chat salvata. Le conversazioni che inizi verranno salvate automaticamente qui.
              </p>
            </div>
          ) : (
            savedChats.map(chat => {
              const isActive = chat.id === activeChatId;
              const msgCount = chat.messages?.length || 0;
              const dateLabel = formatChatTimestamp(chat.updatedAt);

              return (
                <div
                  key={chat.id}
                  data-testid={`assistant-chat-item-${chat.id}`}
                  className={`group flex items-center gap-2 rounded-2xl border transition-colors ${
                    isActive
                      ? 'bg-primary-container/50 border-primary/40'
                      : 'bg-surface-container-low/60 hover:bg-surface-container border-outline-variant/60'
                  }`}
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => selectChat(chat)}
                    className={`flex-1 min-w-0 text-left ${
                      compact ? 'px-3 py-2 min-h-[44px]' : 'px-3.5 py-2.5 min-h-[52px]'
                    } flex items-center gap-2.5`}
                  >
                    <span
                      className={`icon text-[18px] shrink-0 ${
                        isActive ? 'text-primary' : 'text-on-surface-variant'
                      }`}
                    >
                      chat_bubble_outline
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs sm:text-[13px] font-semibold text-on-surface truncate">
                        {chat.title || 'Nuova chat'}
                      </div>
                      <div className="text-[11px] text-on-surface-variant truncate">
                        {msgCount} {msgCount === 1 ? 'messaggio' : 'messaggi'}
                        {dateLabel ? ` · ${dateLabel}` : ''}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={e => deleteSavedChat(chat.id, e)}
                    aria-label="Elimina chat"
                    title="Elimina chat"
                    data-testid={`assistant-delete-chat-${chat.id}`}
                    className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] mr-1.5 text-on-surface-variant hover:text-error shrink-0"
                  >
                    <span className="icon text-[17px]">delete_outline</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderMessagesBody = (compact = false) => (
    <div
      className={`flex-1 min-h-0 overflow-y-auto ${
        compact ? 'px-3 py-3 space-y-2.5' : 'px-4 sm:px-5 py-4 space-y-3.5'
      } bg-surface-container-low/50`}
    >
      {messages.length === 0 ? (
        <div className={compact ? 'space-y-2.5' : 'py-4 space-y-4'}>
          <div
            className={`rounded-2xl bg-surface-container-lowest border border-outline-variant/60 ${
              compact ? 'p-3 text-xs' : 'p-4 text-sm'
            } text-on-surface-variant leading-relaxed`}
          >
            Chiedimi qualsiasi cosa, allega una <strong>foto</strong> dell’orario, della lavagna o del diario per compilare in automatico, oppure detta con il <strong>microfono</strong>.
          </div>

          <div>
            <div className="font-mono text-[10px] font-bold tracking-[0.12em] text-on-surface-variant uppercase mb-2 px-1">
              ESEMPI RAPIDI
            </div>
            <div className={compact ? 'flex flex-col gap-1.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-2'}>
              {(compact ? STARTER_PROMPTS.slice(0, 3) : STARTER_PROMPTS).map(prompt => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendMessage(prompt)}
                  disabled={busy}
                  className={`text-left rounded-2xl bg-surface-container-lowest hover:bg-surface-container border border-outline-variant/70 ${
                    compact ? 'px-3 py-2 text-xs min-h-[40px]' : 'px-3.5 py-3 text-xs sm:text-[13px] min-h-[48px]'
                  } font-medium text-on-surface transition-colors flex items-center justify-between gap-2`}
                >
                  <span>{prompt}</span>
                  <span className="icon text-[15px] text-primary shrink-0">arrow_forward</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        messages.map(m => (
          <motion.div
            key={m.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            data-testid={m.streaming ? 'assistant-streaming-msg' : `assistant-msg-${m.role}`}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`${
              compact ? 'max-w-[92%] px-3 py-2 text-[13px]' : 'max-w-[88%] sm:max-w-[80%] px-4 py-2.5 text-sm'
              } min-w-0 rounded-2xl leading-relaxed break-words ${
                m.role === 'user'
                  ? 'bg-primary text-on-primary rounded-br-md whitespace-pre-wrap'
                  : m.isError
                    ? 'bg-error-container/70 text-on-error-container border border-error/30 rounded-bl-md'
                    : 'bg-surface-container-lowest text-on-surface border border-outline-variant/70 rounded-bl-md'
              }`}
            >
              {m.role === 'user' ? (
                <div className="space-y-1.5">
                  {Array.isArray(m.imagePreviews) && m.imagePreviews.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {m.imagePreviews.map((src, idx) => (
                        <img
                          key={idx}
                          src={src}
                          alt={`Allegato ${idx + 1}`}
                          className="w-16 h-16 object-cover rounded-lg border border-white/25"
                        />
                      ))}
                    </div>
                  ) : m.imageCount > 0 ? (
                    <div className="inline-flex items-center gap-1 text-[11px] font-mono opacity-90">
                      <span className="icon text-[14px]">photo_library</span>
                      <span>{m.imageCount} {m.imageCount === 1 ? 'foto allegata' : 'foto allegate'}</span>
                    </div>
                  ) : null}
                  {m.text && <div>{m.text}</div>}
                </div>
              ) : m.streaming && !m.text?.trim() ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-mono text-on-surface-variant flex items-center gap-2">
                    <span className="icon text-[15px] animate-spin text-primary">progress_activity</span>
                    <span>{statusLabel}</span>
                  </div>
                  {m.thinkingText && (
                    <div className="text-[11.5px] text-on-surface-variant/80 border-t border-outline-variant/40 pt-1.5 line-clamp-3 font-mono whitespace-pre-wrap">
                      {m.thinkingText}
                    </div>
                  )}
                </div>
              ) : m.isError ? (
                <div className="flex items-start gap-2" data-testid="assistant-msg-error">
                  <span className="icon text-[17px] shrink-0 mt-0.5">error</span>
                  <span className="min-w-0 break-words">{m.text}</span>
                </div>
              ) : (
                <MarkdownMessage
                  text={m.text}
                  compact={compact}
                  streaming={Boolean(m.streaming)}
                />
              )}
            </div>

            {m.role === 'assistant' && !m.streaming && (
              <div className={`mt-1.5 ${compact ? 'max-w-[92%]' : 'max-w-[88%] sm:max-w-[80%]'} flex flex-col gap-1.5`}>
                {Array.isArray(m.actions) && m.actions.length > 0 && (
                  <div className="flex flex-col gap-1">
                    {m.actions.map((act, i) => {
                      const label = typeof act === 'string' ? act : (act?.summary || act?.name || '');
                      if (!label) return null;
                      return (
                        <div
                          key={i}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-success-container text-on-success-container px-2.5 py-1 text-[11.5px] font-medium"
                        >
                          <span className="icon text-[14px] shrink-0">check_circle</span>
                          <span>{label}</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  {m.isError && m.retryText && !busy && (
                    <button
                      type="button"
                      onClick={() => sendMessage(m.retryText, { retryMsgId: m.id })}
                      data-testid="assistant-retry-btn"
                      className="btn-tonal px-2.5 py-1 min-h-[30px] text-[11px] font-semibold rounded-lg inline-flex items-center gap-1"
                    >
                      <span className="icon text-[14px]">refresh</span>
                      <span>Riprova</span>
                    </button>
                  )}

                  {!m.isError && m.text?.trim() && (
                    <button
                      type="button"
                      onClick={() => handleCopyMessage(m)}
                      data-testid="assistant-copy-btn"
                      className="btn-ghost px-2.5 py-1 min-h-[30px] text-[11px] font-medium text-on-surface-variant hover:text-on-surface rounded-lg inline-flex items-center gap-1"
                    >
                      <span className="icon text-[14px]">
                        {copiedMsgId === m.id ? 'check' : 'content_copy'}
                      </span>
                      <span>{copiedMsgId === m.id ? 'Copiato' : 'Copia'}</span>
                    </button>
                  )}

                  {m.undoSnapshot && !m.undone && onUndoSnapshot && (
                    <button
                      type="button"
                      disabled={busy || undoingMsgId === m.id}
                      onClick={() => handleUndoMessage(m)}
                      data-testid="assistant-undo-btn"
                      className="btn-tonal px-2.5 py-1 min-h-[30px] text-[11px] font-semibold rounded-lg inline-flex items-center gap-1"
                    >
                      <span className={`icon text-[14px] ${undoingMsgId === m.id ? 'animate-spin' : ''}`}>
                        {undoingMsgId === m.id ? 'progress_activity' : 'undo'}
                      </span>
                      <span>{undoingMsgId === m.id ? 'Ripristino...' : 'Annulla modifiche'}</span>
                    </button>
                  )}

                  {m.undone && (
                    <span
                      data-testid="assistant-undone-label"
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-on-surface-variant"
                    >
                      <span className="icon text-[13px]">history</span>
                      Modifiche annullate
                    </span>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        ))
      )}

      {error && (
        <div
          data-testid="assistant-error"
          className="rounded-2xl bg-error-container text-on-error-container px-3.5 py-2.5 text-xs sm:text-sm flex items-start gap-2 overflow-hidden"
        >
          <span className="icon text-[17px] shrink-0 mt-0.5">error</span>
          <span className="leading-relaxed min-w-0 break-words flex-1">{error}</span>
        </div>
      )}

      <div ref={listEndRef} />
    </div>
  );

  const canSend = Boolean(input.trim() || pendingImages.length > 0) && !processingImage;

  const renderComposer = (compact = false) => (
    <div
      className={
        compact
          ? 'px-3 py-2.5 border-t border-outline-variant/70 bg-surface-container-lowest shrink-0'
          : 'px-4 sm:px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-outline-variant/70 bg-surface-container-lowest shrink-0'
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
        data-testid="assistant-image-input"
      />

      {pendingImages.length > 0 && (
        <div
          data-testid="assistant-image-preview-strip"
          className="flex items-center gap-2 overflow-x-auto pb-2 mb-1.5"
        >
          {pendingImages.map(img => (
            <div key={img.id} className="relative shrink-0">
              <img
                src={img.previewUrl}
                alt={img.name}
                className="w-14 h-14 object-cover rounded-xl border border-outline-variant"
              />
              <button
                type="button"
                onClick={() => removePendingImage(img.id)}
                aria-label={`Rimuovi ${img.name}`}
                data-testid={`assistant-remove-image-${img.id}`}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-surface-container-highest text-on-surface border border-outline-variant flex items-center justify-center shadow-xs"
              >
                <span className="icon text-[13px]">close</span>
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-end gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || processingImage || pendingImages.length >= MAX_AI_IMAGES}
          aria-label="Allega foto o screenshot"
          title="Allega foto orario, lavagna o diario"
          data-testid="assistant-attach-btn"
          className={`btn-ghost ${
            compact ? 'w-10 h-10 min-w-[40px] min-h-[40px]' : 'w-11 h-11 min-w-[44px] min-h-[44px]'
          } p-0 rounded-2xl shrink-0 text-on-surface-variant hover:text-primary`}
        >
          <span className={`icon text-[20px] ${processingImage ? 'animate-spin' : ''}`}>
            {processingImage ? 'progress_activity' : 'add_photo_alternate'}
          </span>
        </button>

        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={
            listening
              ? 'Sto ascoltando...'
              : compact
                ? 'Chiedi o allega foto...'
                : 'Scrivi, allega foto o detta...'
          }
          disabled={busy}
          data-testid="assistant-input"
          className={`flex-1 resize-none ${
            compact ? 'min-h-[40px] max-h-20 py-2 px-3 text-[13px]' : 'min-h-[44px] max-h-28 py-2.5 px-3.5 text-sm'
          } rounded-2xl`}
        />

        <button
          type="button"
          onClick={toggleVoiceInput}
          disabled={busy}
          aria-label={listening ? 'Interrompi dettatura vocale' : 'Dettatura vocale'}
          title={listening ? 'Ferma microfono' : 'Detta a voce'}
          data-testid="assistant-mic-btn"
          className={`${listening ? 'btn-danger animate-pulse' : 'btn-ghost text-on-surface-variant hover:text-primary'} ${
            compact ? 'w-10 h-10 min-w-[40px] min-h-[40px]' : 'w-11 h-11 min-w-[44px] min-h-[44px]'
          } p-0 rounded-2xl shrink-0`}
        >
          <span className="icon text-[20px]">
            {listening ? 'graphic_eq' : 'mic'}
          </span>
        </button>

        {busy ? (
          <button
            type="button"
            onClick={stopGeneration}
            aria-label="Ferma generazione"
            title="Ferma"
            data-testid="assistant-stop-btn"
            className={`btn-tonal ${
              compact ? 'w-10 h-10 min-w-[40px] min-h-[40px]' : 'w-11 h-11 min-w-[44px] min-h-[44px]'
            } p-0 rounded-2xl shrink-0`}
          >
            <span className="icon text-[19px]">stop</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => sendMessage()}
            disabled={!canSend}
            aria-label="Invia messaggio"
            data-testid="assistant-send-btn"
            className={`btn-primary ${
              compact ? 'w-10 h-10 min-w-[40px] min-h-[40px]' : 'w-11 h-11 min-w-[44px] min-h-[44px]'
            } p-0 rounded-2xl shrink-0`}
          >
            <span className="icon text-[19px]">send</span>
          </button>
        )}
      </div>
    </div>
  );

  // ── Mode: Minimized Floating Icon Dock ──────────────────────────────────────
  if (mode === 'minimized') {
    const dockText = busy
      ? statusLabel
      : error
        ? 'Errore risposta'
        : unreadReply
          ? 'Risposta pronta'
          : 'Assistente AI';

    return (
      <motion.div
        key="assistant-minimized"
        initial={{ opacity: 0, y: 18, scale: 0.92 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 14, scale: 0.92 }}
        transition={SPRING_SNAPPY}
        data-testid="assistant-minimized"
        className="fixed z-50 bottom-[76px] left-4 lg:bottom-6 lg:left-6 max-w-[calc(100vw-88px)] rounded-2xl bg-surface-container-lowest border border-outline-variant shadow-xl p-1.5 flex items-center gap-1"
      >
        <button
          type="button"
          onClick={() => setMode('modal')}
          aria-label="Apri assistente AI"
          data-testid="assistant-minimized-restore"
          className={`min-h-[40px] px-3 py-1.5 rounded-xl inline-flex items-center gap-2 text-xs font-semibold transition-colors whitespace-nowrap min-w-0 ${
            error && !busy
              ? 'bg-error-container text-on-error-container'
              : unreadReply
                ? 'bg-primary-container text-on-primary-container'
                : 'hover:bg-surface-container text-on-surface'
          }`}
        >
          <span className={`icon text-[18px] shrink-0 ${busy ? 'animate-spin text-primary' : error ? 'text-error' : 'text-primary'}`}>
            {busy ? 'progress_activity' : error ? 'error' : 'smart_toy'}
          </span>
          <span className="truncate max-w-[155px] sm:max-w-[200px]">{dockText}</span>
        </button>

        <button
          type="button"
          onClick={enterPip}
          aria-label="Apri Picture-in-Picture"
          title="Picture-in-Picture"
          data-testid="assistant-minimized-pip"
          className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0"
        >
          <span className="icon text-[18px]">picture_in_picture_alt</span>
        </button>

        <button
          type="button"
          onClick={handleClose}
          aria-label="Chiudi assistente"
          title="Chiudi"
          data-testid="assistant-minimized-close"
          className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0"
        >
          <span className="icon text-[18px]">close</span>
        </button>
      </motion.div>
    );
  }

  // ── Mode: Draggable Picture-in-Picture Island ───────────────────────────────
  if (mode === 'pip') {
    return (
      <div
        key="assistant-pip"
        data-testid="assistant-pip"
        role="dialog"
        aria-label="Assistente Scolastico Picture-in-Picture"
        style={{
          width: pipRect.width,
          height: pipRect.height,
          transform: `translate3d(${pipPos.x}px, ${pipPos.y}px, 0)`,
        }}
        className={`fixed top-0 left-0 z-50 ${dragging ? 'select-none' : ''}`}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={SPRING_SOFT}
          className="w-full h-full bg-surface-container-lowest border border-outline-variant rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        >
        <div
          data-testid="assistant-pip-drag-handle"
          onPointerDown={handlePipDragStart}
          className="flex items-center justify-between gap-1.5 px-2.5 py-2 border-b border-outline-variant/70 bg-surface-container-low/80 shrink-0 touch-none cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen(o => !o)}
              aria-label={menuOpen ? 'Chiudi cronologia chat' : 'Apri cronologia chat'}
              title="Chat salvate"
              data-testid="assistant-menu-btn"
              className={`btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0 ${menuOpen ? 'bg-primary-container text-on-primary-container' : ''}`}
            >
              <span className="icon text-[18px]">{menuOpen ? 'menu_open' : 'menu'}</span>
            </button>
            <span className="icon text-[16px] text-on-surface-variant shrink-0">drag_indicator</span>
            <div className="min-w-0">
              <div className="font-display font-bold text-xs text-on-surface leading-tight truncate">
                Assistente AI
              </div>
              <div className="text-[10.5px] text-on-surface-variant leading-tight truncate">
                {busy ? statusLabel : 'Trascina per spostare'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setMode('modal')}
              aria-label="Espandi assistente"
              title="Espandi"
              data-testid="assistant-pip-expand"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
            >
              <span className="icon text-[18px]">open_in_full</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('minimized')}
              aria-label="Riduci a icona"
              title="Riduci a icona"
              data-testid="assistant-pip-minimize"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
            >
              <span className="icon text-[18px]">remove</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Chiudi assistente"
              title="Chiudi"
              data-testid="assistant-pip-close"
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px]"
            >
              <span className="icon text-[18px]">close</span>
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {renderMessagesBody(true)}
          {renderComposer(true)}
          {renderHistoryDrawer(true)}
        </div>
        </motion.div>
      </div>
    );
  }

  // ── Mode: Full Modal ────────────────────────────────────────────────────────
  return (
    <ModalOverlay
      className="overlay items-end sm:items-center justify-center p-0 sm:p-4"
      onBackdropClick={() => {
        if (busy) {
          setMode('minimized');
        } else {
          handleClose();
        }
      }}
    >
      <ModalPanel
        testId="assistant-modal"
        role="dialog"
        ariaLabel="Assistente Scolastico AI"
        className="w-full sm:max-w-2xl h-[86dvh] sm:h-[78dvh] max-h-[720px] bg-surface-container-lowest border border-outline-variant rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-5 py-3.5 border-b border-outline-variant/70 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen(o => !o)}
              aria-label={menuOpen ? 'Chiudi cronologia chat' : 'Apri cronologia chat'}
              title="Chat salvate"
              data-testid="assistant-menu-btn"
              className={`btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0 ${menuOpen ? 'bg-primary-container text-on-primary-container' : ''}`}
            >
              <span className="icon text-[20px]">{menuOpen ? 'menu_open' : 'menu'}</span>
            </button>

            <div className="hidden sm:flex w-10 h-10 rounded-2xl bg-primary-container text-on-primary-container items-center justify-center shrink-0">
              <span className={`icon text-[22px] ${busy ? 'animate-spin' : ''}`}>
                {busy ? 'progress_activity' : 'smart_toy'}
              </span>
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base sm:text-lg text-on-surface leading-tight truncate">
                Assistente AI
              </h2>
              <p className="text-xs text-on-surface-variant truncate">
                {busy ? statusLabel : 'Crea, modifica, allega foto e detta a voce'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {messages.length > 0 && !busy && (
              <button
                type="button"
                onClick={startNewChat}
                className="btn-ghost px-2.5 sm:px-3 py-1.5 min-h-[36px] text-xs font-semibold whitespace-nowrap shrink-0"
                title="Nuova chat"
                data-testid="assistant-header-new-btn"
              >
                <span className="icon text-[16px]">edit_square</span>
                <span className="hidden sm:inline">Nuova</span>
              </button>
            )}
            <button
              type="button"
              onClick={enterPip}
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0"
              aria-label="Modalità Picture-in-Picture"
              title="Picture-in-Picture"
              data-testid="assistant-modal-pip"
            >
              <span className="icon text-[19px]">picture_in_picture_alt</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('minimized')}
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0"
              aria-label="Riduci a icona"
              title="Riduci a icona"
              data-testid="assistant-modal-minimize"
            >
              <span className="icon text-[19px]">remove</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="btn-icon w-9 h-9 min-w-[36px] min-h-[36px] shrink-0"
              aria-label="Chiudi assistente"
              data-testid="assistant-modal-close"
            >
              <span className="icon">close</span>
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {renderMessagesBody(false)}
          {renderComposer(false)}
          {renderHistoryDrawer(false)}
        </div>
      </ModalPanel>
    </ModalOverlay>
  );
}
