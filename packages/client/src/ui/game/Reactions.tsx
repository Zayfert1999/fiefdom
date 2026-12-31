/** Временные реакции живут только в HUD текущей сетевой партии. */
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { SmilePlus, X } from 'lucide-react';
import { REACTIONS, REACTION_MS, type PlayerReaction, type Reaction } from '@fiefdom/shared/protocol/events';
import { getSocket } from '@/network/socket';
import styles from './game.module.css';

const labels = ["reactions.goodMove", "reactions.bravo", "reactions.funny", "reactions.surprised", "reactions.sad", "reactions.angry", "reactions.thinking", "reactions.love"];

export function useReactions(roomId: string | null) {
    const [active, setActive] = useState(new Map<string, Reaction>());
    useEffect(() => {
        if (!roomId) return;
        const socket = getSocket();
        const timers = new Map<string, number>();
        function receive(event: PlayerReaction) {
            if (event.roomId !== roomId) return;
            const { playerId, face } = event;
            window.clearTimeout(timers.get(playerId));
            setActive(prev => new Map(prev).set(playerId, face));
            timers.set(playerId, window.setTimeout(() => {
                timers.delete(playerId);
                setActive(prev => {
                    const next = new Map(prev);
                    next.delete(playerId);
                    return next;
                });
            }, REACTION_MS));
        }
        function clear() {
            timers.forEach(id => window.clearTimeout(id));
            timers.clear();
            setActive(new Map());
        }
        socket.on('game:reaction', receive);
        socket.on('disconnect', clear);
        return () => {
            socket.off('game:reaction', receive);
            socket.off('disconnect', clear);
            clear();
        };
    }, [roomId]);
    return active;
}

export function ReactionPicker({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        function outside(e: PointerEvent) {
            if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false);
        }
        function escape(e: KeyboardEvent) {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setOpen(false);
            box.current?.querySelector('button')?.focus();
        }
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', escape, true);
        return () => {
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', escape, true);
        };
    }, [open]);
    return (
        <div ref={box} className={styles.reactionPicker} data-camera-occluder>
            <button type="button" className={styles.controlButton} aria-label={t("reactions.title")}
                disabled={disabled} aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? <X aria-hidden="true" /> : <SmilePlus aria-hidden="true" />}
            </button>
            {open && <div role="group" aria-label={t("reactions.choose")}>
                {REACTIONS.map((face, i) => (
                    <button type="button" key={face} aria-label={t(labels[i])} disabled={disabled}
                        onClick={() => {
                            setOpen(false);
                            box.current?.querySelector('button')?.focus();
                            const socket = getSocket();
                            if (socket.connected) socket.volatile.emit('game:reaction', face);
                        }}>{face}</button>
                ))}
            </div>}
        </div>
    );
}
