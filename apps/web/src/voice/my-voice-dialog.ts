import { h } from '../ui/dom';
import { music } from '../ui/music';
import {
  canRecord,
  deleteAllMyClips,
  deleteMyClip,
  loadMyVoice,
  MAX_CLIP_MS,
  myClip,
  recordClip,
  saveMyClip,
} from './my-voice';
import { BASE_LINES, VOICE_LINES, type VoiceLineId } from './packs';

/**
 * Atelier « Ma voix » (Lot 5) : enregistrer, réécouter, effacer chaque réplique. Tout reste sur
 * cet appareil ; rien n'est envoyé (ni au serveur, ni aux autres joueurs).
 */
export async function openMyVoice(): Promise<void> {
  await loadMyVoice();
  const titleId = 'ma-voix-title';
  const status = h('p', { class: 'small', role: 'status' });
  const rows = h('ul', { class: 'my-voice-lines' });
  let stopCurrent: (() => void) | null = null;

  const render = (): void => {
    rows.replaceChildren(...VOICE_LINES.map(row));
  };

  const row = (line: VoiceLineId): HTMLElement => {
    const has = myClip(line) !== null;
    const rec = h(
      'button',
      { class: 'btn btn-small', type: 'button', disabled: !canRecord() },
      '● Enregistrer',
    );
    const listen = h(
      'button',
      { class: 'btn btn-small', type: 'button', disabled: !has },
      '▶ Écouter',
    );
    const del = h('button', { class: 'btn btn-small', type: 'button', disabled: !has }, 'Effacer');
    rec.addEventListener('click', () => {
      if (stopCurrent) {
        stopCurrent();
        return;
      }
      void (async () => {
        try {
          const r = await recordClip();
          stopCurrent = r.stop;
          rec.textContent = '■ Arrêter';
          status.textContent = `Enregistrement de « ${BASE_LINES[line].text} »… (${MAX_CLIP_MS / 1000} s au plus)`;
          const clip = await r.done;
          stopCurrent = null;
          await saveMyClip(line, clip);
          status.textContent = `« ${BASE_LINES[line].text} » enregistrée sur cet appareil.`;
        } catch {
          stopCurrent = null;
          status.textContent =
            'Micro indisponible ou refusé. Autorise le micro dans ton navigateur pour enregistrer.';
        }
        render();
      })();
    });
    listen.addEventListener('click', () => {
      const clip = myClip(line);
      if (clip) voiceSample(clip);
    });
    del.addEventListener('click', () => {
      void deleteMyClip(line).then(() => {
        status.textContent = `« ${BASE_LINES[line].text} » effacée.`;
        render();
      });
    });
    return h(
      'li',
      { class: 'my-voice-line' },
      h('span', {}, `« ${BASE_LINES[line].text} »`),
      h('span', { class: 'muted small' }, has ? 'Enregistrée' : 'Pas encore'),
      h('span', { class: 'btn-row' }, rec, listen, del),
    );
  };

  const clearAll = h('button', { class: 'btn btn-danger', type: 'button' }, 'Tout effacer');
  const close = h('button', { class: 'btn btn-primary', type: 'button' }, 'Fermer');
  const dialog = h(
    'dialog',
    { class: 'my-voice-dialog', 'aria-labelledby': titleId },
    h('h2', { id: titleId }, 'Ma voix'),
    h(
      'p',
      { class: 'small' },
      'Tes répliques restent sur cet appareil : elles ne sont jamais envoyées ni entendues par les autres joueurs. Une réplique non enregistrée reste muette.',
    ),
    canRecord()
      ? null
      : h('p', { class: 'small' }, 'Ce navigateur ne permet pas d’enregistrer le micro.'),
    rows,
    status,
    h('div', { class: 'btn-row' }, clearAll, close),
  );
  clearAll.addEventListener('click', () => {
    void deleteAllMyClips().then(() => {
      status.textContent = 'Toutes tes répliques sont effacées.';
      render();
    });
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener(
    'close',
    () => {
      stopCurrent?.();
      dialog.remove();
    },
    { once: true },
  );
  render();
  document.body.append(dialog);
  dialog.showModal();
}

function voiceSample(clip: Blob): void {
  // Réécoute demandée : au volume des voix, sans l'anti-spam d'une partie.
  const url = URL.createObjectURL(clip);
  const audio = new Audio(url);
  audio.volume = music().settings.voiceVolume;
  audio.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true });
  void audio.play().catch(() => URL.revokeObjectURL(url));
}
