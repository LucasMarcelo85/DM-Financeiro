import * as evo from './evolution.js';
import * as meta from './meta.js';

// Camada única para falar com um WhatsApp, seja ele conectado por QR Code (Evolution) ou pela API oficial (Meta).
export const getState = (inst) => (inst.provider === 'meta' ? meta.getState(inst) : evo.getState(inst.name));

// `to`: número com DDI (ex.: 5585999999999) ou, em grupos, o identificador do grupo.
export const sendText = (inst, to, text, options) => (inst.provider === 'meta'
  ? meta.sendText(inst, to, text, options)
  : evo.sendText(inst.name, to, text, options));

// file: { mediatype, mimetype, fileName, caption, base64 }
export const sendMedia = (inst, to, file) => (inst.provider === 'meta' ? meta.sendMedia(inst, to, file) : evo.sendMedia(inst.name, to, file));
