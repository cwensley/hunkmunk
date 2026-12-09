import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';

type Message = { id: string; text: string; severity: 'error' | 'warning'; dismiss?: () => void };
const StatusContext = createContext<{
  messages: Message[];
  register: (message: Message) => () => void;
  dismiss: (message: Message) => void;
} | undefined>(undefined);

export function StatusMessages({ children }: { children: React.ReactNode }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const register = useCallback((message: Message) => {
    setMessages(previous => [...previous.filter(item => item.id !== message.id), message]);
    return () => setMessages(previous => previous.filter(item => item.id !== message.id));
  }, []);
  const dismiss = (message: Message) => {
    message.dismiss?.();
    setMessages(previous => previous.filter(item => item.id !== message.id));
  };
  return <StatusContext.Provider value={{ messages, register, dismiss }}>{children}</StatusContext.Provider>;
}

// Mount beside the failed view so recovery, navigation, and repository changes
// automatically remove its message from the shared header.
export function StatusMessage({ message, severity = 'error', dismiss }: {
  message?: string; severity?: Message['severity']; dismiss?: () => void;
}) {
  const context = useContext(StatusContext);
  const register = context?.register;
  const id = useId();
  const onDismiss = useRef(dismiss);
  onDismiss.current = dismiss;
  useEffect(() => {
    if (!message || !register) return;
    return register({ id, text: message, severity, dismiss: () => onDismiss.current?.() });
  }, [id, message, severity, register]);
  return null;
}

export function HeaderMessages() {
  const context = useContext(StatusContext);
  const messages = context?.messages ?? [];
  if (!messages.length) return null;
  const latest = messages[messages.length - 1];
  return <details className={'header-messages ' + latest.severity}>
    <summary title={messages.map(message => message.text).join('\n\n')}>
      <span role="alert">{latest.text}</span>
      <small>{messages.length > 1 ? `${messages.length} messages` : 'Details'}</small>
    </summary>
    <div className="header-message-list" aria-label="Errors and warnings">
      {messages.map(message => <div className={'header-message ' + message.severity} key={message.id}>
        <p>{message.text}</p>
        <button className="bulk" onClick={() => context?.dismiss(message)}>Dismiss</button>
      </div>)}
    </div>
  </details>;
}
