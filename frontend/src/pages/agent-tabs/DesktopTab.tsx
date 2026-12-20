import { useEffect, useRef, useState } from 'react';
import type {
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { getToken, websocketUrl } from '../../api';
import { virtualKeyForEvent } from '../../lib/keyboard';
import type { LiveFrame } from '../../types';
import { Icon } from '../../components/Icon';
import type { BadgeTone } from '../../components/ui';
import { Badge, Button, Callout, ErrorBanner, Field } from '../../components/ui';
import { clamp, cx, isRecord, shortId } from '../../utils';
import { TabHeader, ReadOnlyNotice } from './shared';
import type { AgentTabProps } from './shared';

type StreamState = 'idle' | 'connecting' | 'streaming' | 'error';
type MouseButton = 'left' | 'right' | 'middle';

interface PointerState {
  button: MouseButton;
  startX: number;
  startY: number;
  downSent: boolean;
}

interface Point {
  x: number;
  y: number;
}

type LiveInputMessage =
  | {
      type: 'mouse';
      x: number;
      y: number;
      action: 'move' | 'down' | 'up' | 'click' | 'wheel';
      button: MouseButton;
      delta?: number;
    }
  | { type: 'key'; vk: number; action: 'down' | 'up' }
  | { type: 'text'; text: string };

const STATE_LABEL: Record<StreamState, string> = {
  idle: 'Stopped',
  connecting: 'Connecting',
  streaming: 'Streaming',
  error: 'Disconnected',
};

const STATE_TONE: Record<StreamState, BadgeTone> = {
  idle: 'neutral',
  connecting: 'info',
  streaming: 'success',
  error: 'danger',
};

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 720;
const DRAG_THRESHOLD = 0.004;

function buttonForEvent(button: number): MouseButton {
  if (button === 2) return 'right';
  if (button === 1) return 'middle';
  return 'left';
}

export function DesktopTab({ agent, canOperate }: AgentTabProps) {
  const [streamState, setStreamState] = useState<StreamState>('idle');
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const pointerRef = useRef<PointerState | null>(null);
  const lastPointRef = useRef<Point | null>(null);
  const moveFrameRef = useRef<number | null>(null);
  const pendingMoveRef = useRef<Point | null>(null);
  const suppressClickRef = useRef(false);
  const pressedKeysRef = useRef<Set<number>>(new Set());

  const isActive = streamState === 'connecting' || streamState === 'streaming';

  function clearCanvas() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = DEFAULT_WIDTH;
    canvas.height = DEFAULT_HEIGHT;
    const context = canvas.getContext('2d');
    if (context) context.clearRect(0, 0, canvas.width, canvas.height);
  }

  function releaseAllKeys() {
    const keys = pressedKeysRef.current;
    if (keys.size === 0) return;
    for (const vk of keys) sendInput({ type: 'key', vk, action: 'up' });
    keys.clear();
  }

  function closeSocket() {
    // Release any held remote keys before the socket goes away.
    releaseAllKeys();
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket) {
      try {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'stop' }));
      } catch {
        // The server tears the session down when the socket closes anyway.
      }
      socket.close();
    }
    if (moveFrameRef.current !== null) {
      window.cancelAnimationFrame(moveFrameRef.current);
      moveFrameRef.current = null;
    }
    pendingMoveRef.current = null;
    pointerRef.current = null;
  }

  function resetDisplayState() {
    clearCanvas();
    setFrameSize(null);
    setSessionId(null);
  }

  function stopStream() {
    closeSocket();
    resetDisplayState();
    setError(null);
    setText('');
    setStreamState('idle');
  }

  // Tear the live session down on unmount or when the selected agent changes.
  useEffect(() => {
    return () => {
      closeSocket();
      pressedKeysRef.current.clear();
    };
  }, [agent.id]);

  // If the window loses focus while a key is held, the browser will not send
  // the matching keyup to the canvas. Release everything on the remote side.
  useEffect(() => {
    const handleWindowBlur = () => releaseAllKeys();
    window.addEventListener('blur', handleWindowBlur);
    return () => window.removeEventListener('blur', handleWindowBlur);
  }, []);

  // React's onWheel is passive, so listen natively to both prevent page scroll
  // and forward the wheel to the remote desktop.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (event: WheelEvent) => {
      if (!isActive || event.deltaY === 0) return;
      event.preventDefault();
      const point = pointFromClient(event.clientX, event.clientY, canvas);
      sendInput({
        type: 'mouse',
        x: point.x,
        y: point.y,
        action: 'wheel',
        button: 'left',
        delta: event.deltaY < 0 ? 1 : -1,
      });
    };
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [isActive]);

  function sendInput(message: LiveInputMessage) {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  function startStream() {
    if (!canOperate || !agent.online || socketRef.current) return;
    const token = getToken();
    if (!token) {
      setError('Your session has expired. Sign in again to start a live session.');
      return;
    }

    resetDisplayState();
    setError(null);
    setSessionId(null);
    setStreamState('connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(websocketUrl('/api/ws/live', { agentId: agent.id, token }));
    } catch {
      setStreamState('error');
      setError('Could not open a live desktop connection.');
      return;
    }
    socketRef.current = socket;

    let decoding = false;
    let pendingFrame: LiveFrame | null = null;

    const processFrame = (frame: LiveFrame) => {
      if (decoding) {
        pendingFrame = frame;
        return;
      }
      if (socketRef.current !== socket) return;
      decoding = true;
      const image = new Image();
      image.onload = () => {
        if (socketRef.current !== socket) {
          decoding = false;
          pendingFrame = null;
          return;
        }
        const canvas = canvasRef.current;
        if (canvas) {
          if (canvas.width !== frame.width) canvas.width = frame.width;
          if (canvas.height !== frame.height) canvas.height = frame.height;
          const context = canvas.getContext('2d');
          if (context) context.drawImage(image, 0, 0, frame.width, frame.height);
        }
        setFrameSize((current) =>
          current && current.width === frame.width && current.height === frame.height
            ? current
            : { width: frame.width, height: frame.height },
        );
        setStreamState((current) => (current === 'streaming' ? current : 'streaming'));
        decoding = false;
        if (pendingFrame) {
          const next = pendingFrame;
          pendingFrame = null;
          processFrame(next);
        }
      };
      image.onerror = () => {
        decoding = false;
        if (socketRef.current === socket) setError('A desktop frame could not be decoded.');
        if (pendingFrame) {
          const next = pendingFrame;
          pendingFrame = null;
          processFrame(next);
        }
      };
      image.src = `data:image/jpeg;base64,${frame.data}`;
    };

    socket.onmessage = (event: MessageEvent) => {
      if (socketRef.current !== socket || typeof event.data !== 'string') return;
      let payload: unknown;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!isRecord(payload) || typeof payload.type !== 'string') return;

      if (payload.type === 'ready') {
        setSessionId(typeof payload.sessionId === 'string' ? payload.sessionId : null);
        setStreamState('streaming');
        return;
      }
      if (payload.type === 'frame') {
        if (
          typeof payload.data !== 'string' ||
          typeof payload.width !== 'number' ||
          typeof payload.height !== 'number' ||
          payload.width <= 0 ||
          payload.height <= 0
        ) {
          return;
        }
        processFrame({
          width: payload.width,
          height: payload.height,
          data: payload.data,
          ts: typeof payload.ts === 'number' ? payload.ts : 0,
        });
      }
    };

    socket.onerror = () => {
      if (socketRef.current === socket) setError('The live desktop connection encountered an error.');
    };

    socket.onclose = (event: CloseEvent) => {
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      pressedKeysRef.current.clear();
      setStreamState('error');
      setError(event.reason?.trim() || 'The live desktop stream ended. The agent may have gone offline.');
      setSessionId(null);
    };
  }

  function pointFromClient(clientX: number, clientY: number, element: HTMLElement): Point {
    const rect = element.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) / Math.max(rect.width, 1), 0, 1),
      y: clamp((clientY - rect.top) / Math.max(rect.height, 1), 0, 1),
    };
  }

  function pointFromMouse(event: ReactMouseEvent<HTMLCanvasElement>): Point {
    return pointFromClient(event.clientX, event.clientY, event.currentTarget);
  }

  function queueMove(point: Point) {
    pendingMoveRef.current = point;
    if (moveFrameRef.current !== null) return;
    moveFrameRef.current = window.requestAnimationFrame(() => {
      moveFrameRef.current = null;
      const next = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (next) sendInput({ type: 'mouse', x: next.x, y: next.y, action: 'move', button: 'left' });
    });
  }

  function handleMouseDown(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!isActive || event.button < 0 || event.button > 2) return;
    const point = pointFromMouse(event);
    const button = buttonForEvent(event.button);
    event.preventDefault();
    event.currentTarget.focus();
    suppressClickRef.current = false;
    pointerRef.current = { button, startX: point.x, startY: point.y, downSent: false };
    lastPointRef.current = point;
    if (button !== 'left') {
      sendInput({ type: 'mouse', x: point.x, y: point.y, action: 'down', button });
      if (pointerRef.current) pointerRef.current.downSent = true;
    }
  }

  function handleMouseMove(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!isActive) return;
    const point = pointFromMouse(event);
    lastPointRef.current = point;
    queueMove(point);
    const state = pointerRef.current;
    if (state && state.button === 'left' && !state.downSent) {
      const distance = Math.hypot(point.x - state.startX, point.y - state.startY);
      if (distance > DRAG_THRESHOLD) {
        state.downSent = true;
        sendInput({ type: 'mouse', x: point.x, y: point.y, action: 'down', button: 'left' });
      }
    }
  }

  function handleMouseUp(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!isActive) return;
    const state = pointerRef.current;
    if (!state || buttonForEvent(event.button) !== state.button) return;
    const point = pointFromMouse(event);
    lastPointRef.current = point;
    if (state.downSent) {
      sendInput({ type: 'mouse', x: point.x, y: point.y, action: 'up', button: state.button });
      if (state.button === 'left') suppressClickRef.current = true;
    }
    pointerRef.current = null;
  }

  function handleMouseLeave() {
    const state = pointerRef.current;
    pointerRef.current = null;
    if (!state || !state.downSent) return;
    const point = lastPointRef.current ?? { x: clamp(state.startX, 0, 1), y: clamp(state.startY, 0, 1) };
    sendInput({ type: 'mouse', x: point.x, y: point.y, action: 'up', button: state.button });
  }

  function handleClick(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!isActive || event.button !== 0) return;
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (event.detail !== 1) return;
    const point = pointFromMouse(event);
    sendInput({ type: 'mouse', x: point.x, y: point.y, action: 'click', button: 'left' });
  }

  function handleDoubleClick(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (!isActive || event.button !== 0) return;
    const point = pointFromMouse(event);
    // The first click was already delivered by the click handler; this adds
    // the second click of the double-click sequence.
    sendInput({ type: 'mouse', x: point.x, y: point.y, action: 'click', button: 'left' });
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLCanvasElement>) {
    if (!isActive) return;
    const vk = virtualKeyForEvent(event.nativeEvent);
    if (vk === null) return;
    event.preventDefault();
    pressedKeysRef.current.add(vk);
    sendInput({ type: 'key', vk, action: 'down' });
  }

  function handleKeyUp(event: ReactKeyboardEvent<HTMLCanvasElement>) {
    if (!isActive) return;
    const vk = virtualKeyForEvent(event.nativeEvent);
    if (vk === null) return;
    event.preventDefault();
    pressedKeysRef.current.delete(vk);
    sendInput({ type: 'key', vk, action: 'up' });
  }

  function handleCanvasBlur() {
    releaseAllKeys();
  }

  function handleTextSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isActive || !text) return;
    sendInput({ type: 'text', text });
    setText('');
  }

  const controls = (
    <>
      <Button
        variant="primary"
        onClick={startStream}
        disabled={!canOperate || !agent.online || isActive}
        title={
          !canOperate
            ? 'Operator access required'
            : !agent.online
              ? 'The agent is offline'
              : isActive
                ? 'The live desktop is already active'
                : 'Start the live desktop stream'
        }
      >
        <Icon name="play" size={14} />
        Start stream
      </Button>
      <Button variant="secondary" onClick={stopStream} disabled={!isActive} title="Stop the live desktop stream">
        <Icon name="stop" size={14} />
        Stop
      </Button>
    </>
  );

  return (
    <>
      <TabHeader
        title="Desktop"
        description="Interactive live view of the agent's primary display. Input is sent as normalized mouse coordinates and Windows virtual-key codes."
        actions={canOperate ? controls : undefined}
      />

      {!canOperate && <ReadOnlyNotice>Starting a live desktop session requires the operator role.</ReadOnlyNotice>}
      {canOperate && !agent.online && (
        <Callout tone="warning" title="Agent offline">
          The live desktop becomes available when the agent reconnects.
        </Callout>
      )}

      <div className="desktop-status-row">
        <div className="desktop-status-group">
          <Badge tone={STATE_TONE[streamState]}>{STATE_LABEL[streamState]}</Badge>
          {isActive && streamState === 'connecting' && <span className="loading-inline">Negotiating stream…</span>}
          {sessionId && <span className="muted small mono">session {shortId(sessionId, 10)}</span>}
        </div>
        <div className="desktop-status-group">
          <span className="desktop-meta-label">Frame size</span>
          <span className="desktop-meta-value mono">
            {frameSize ? `${frameSize.width} × ${frameSize.height}` : '—'}
          </span>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="remote-viewport">
        <canvas
          ref={canvasRef}
          width={DEFAULT_WIDTH}
          height={DEFAULT_HEIGHT}
          className={cx('remote-canvas', isActive && 'remote-canvas-active')}
          tabIndex={0}
          aria-label={`Live desktop for ${agent.hostname || agent.name || agent.id}`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onBlur={handleCanvasBlur}
        />
        {!frameSize && (
          <div className="remote-overlay">
            <span className="remote-overlay-icon" aria-hidden="true">
              <Icon name="agents" size={30} />
            </span>
            <strong>
              {streamState === 'connecting' || streamState === 'streaming'
                ? 'Waiting for the first frame…'
                : streamState === 'error'
                  ? 'Stream disconnected'
                  : canOperate
                    ? 'Live desktop is idle'
                    : 'Live desktop is unavailable'}
            </strong>
            <span>
              {streamState === 'error'
                ? 'Review the connection message above, then start a new session.'
                : streamState === 'connecting' || streamState === 'streaming'
                  ? 'The agent is preparing the display stream.'
                  : canOperate
                    ? agent.online
                      ? 'Start the stream to view and control the remote desktop.'
                      : 'The agent must be online to start a session.'
                    : 'Ask an operator to start a live session.'}
            </span>
          </div>
        )}
      </div>

      {canOperate && (
        <section className="card desktop-input-card">
          <div className="desktop-input-grid">
            <div className="desktop-help">
              <h3>Input controls</h3>
              <p>
                Click the desktop to focus it. Left-click sends a click, drag sends a held button, right-click opens
                the remote context menu and the mouse wheel scrolls. Keyboard and modifier keys are forwarded while the
                canvas is focused.
              </p>
            </div>
            <form className="desktop-text-form" onSubmit={handleTextSubmit}>
              <Field label="Send text" htmlFor="desktop-text">
                <input
                  id="desktop-text"
                  className="input"
                  type="text"
                  placeholder="Type text to send to the focused window"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  disabled={!isActive}
                  autoComplete="off"
                />
              </Field>
              <Button type="submit" variant="secondary" disabled={!isActive || !text}>
                Send text
              </Button>
            </form>
          </div>
        </section>
      )}
    </>
  );
}
