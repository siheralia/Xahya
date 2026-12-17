// Pure narrative rules. Never accept an author, name, palette or flair from a client.
export const REACTIONS = Object.freeze(["❤️","😂","😮","🔥","🥺","😭","👏","👀","✨","💀","😍","😡","😴"]);
export const PALETTE_KEYS = ["primary","secondary","accent","background","surface","border","foreground","muted"];
export function normalizeStyle(input = {}) {
  const marker = (value, fallback) => typeof value === "string" && value.length <= 80 && !/[\r\n\u0000-\u001f]/u.test(value) ? value : fallback;
  return {
    dialogueStart: marker(input?.dialogueStart,"—"),
    dialogueEnd: marker(input?.dialogueEnd,""),
    thoughtStart: marker(input?.thoughtStart,"«"),
    thoughtEnd: marker(input?.thoughtEnd,"»"),
    useFlair: input?.useFlair === true,
    actionItalic: input?.actionItalic !== false,
    dialogueColor: PALETTE_KEYS.includes(input?.dialogueColor) ? input.dialogueColor : "accent"
  };
}
export function snapshotStyle(character, input) {
  const settings = normalizeStyle(input);
  const palette = Object.fromEntries(PALETTE_KEYS.filter(k => typeof character.themePalette?.[k] === "string" && /^#[0-9a-f]{6}$/i.test(character.themePalette[k])).map(k=>[k,character.themePalette[k]]));
  return { ...settings, customDialogueStart: settings.dialogueStart, dialogueStart: settings.useFlair && character.flair ? character.flair : settings.dialogueStart, flair: character.flair ?? "", palette };
}
export function normalizeBlocks(input, allowMedia = false) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 100) throw new Error("Escrito inválido");
  let size = 0;
  const mediaIds = new Set();
  const result = input.map(block => {
    if (block?.kind === "image") {
      if (!allowMedia || !Number.isSafeInteger(block.mediaId) || block.mediaId <= 0 || mediaIds.has(block.mediaId) || mediaIds.size >= 8 || typeof block.text !== "string" || block.text.length > 300) throw new Error("Imagen inválida");
      mediaIds.add(block.mediaId);
      return {kind:"image",mediaId:block.mediaId,text:block.text};
    }
    if (!["action","dialogue","thought","text"].includes(block?.kind) || typeof block.text !== "string" || !block.text.trim()) throw new Error("Bloque inválido");
    size += block.text.length;
    return {kind:block.kind,text:block.text};
  });
  if (size > 30000) throw new Error("El escrito supera 30 000 caracteres");
  return result;
}
export function canRead(scene,userId,member=null) {
  return scene.visibility==="PUBLIC" || Number(scene.ownerId)===Number(userId) || member==="APPROVED";
}
export function canReply(scene,userId,member=null) {
  if(!canRead(scene,userId,member)||scene.closed)return false;
  if(Number(scene.ownerId)===Number(userId))return true;
  if(scene.participation==="SOLO")return false;
  return member==="APPROVED" || (scene.visibility==="PUBLIC" && scene.participation==="OPEN");
}

/** Keep author-selected formatting, but resolve character appearance on each read. */
export function liveStyle(saved, character) {
  if (!character) return saved;
  const settings = normalizeStyle({...saved, dialogueStart: saved?.customDialogueStart ?? (saved?.useFlair ? "—" : saved?.dialogueStart)});
  return snapshotStyle(character, settings);
}
