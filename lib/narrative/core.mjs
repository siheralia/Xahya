// Pure narrative rules. Never accept an author, name, palette or flair from a client.
export const REACTIONS = Object.freeze(["❤️","😂","😮","🔥","🥺","😭","👏","👀","✨","💀","😍","😡","😴"]);
export const PALETTE_KEYS = ["primary","secondary","accent","background","surface","border","foreground","muted"];

export const TEXT_EFFECTS = Object.freeze(["plain","bold","italic","boldItalic","quote","mono","underline","strike"]);
const colorRef=(value,fallback)=>typeof value==="string"&&(PALETTE_KEYS.includes(value)||/^#[0-9a-f]{6}$/i.test(value))?value:fallback;
const effect=(value,fallback)=>TEXT_EFFECTS.includes(value)?value:fallback;
const cleanFrame=value=>typeof value==="string"?value.replace(/\r\n?/g,"\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g,"").split("\n").slice(0,12).map(line=>Array.from(line).slice(0,160).join("")).join("\n"):"";
export function resolveNarrativeColor(palette,ref){
 return typeof ref==="string"&&/^#[0-9a-f]{6}$/i.test(ref)?ref:palette?.[ref];
}
export function frameLines(style,name){
 const frame=cleanFrame(style?.frame);
 if(!frame.trim())return [];
 return frame.split("\n").map((line,index)=>({text:line.replace(/\{(name|flair)\}/g,(_,key)=>key==="name"?String(name??""):String(style?.flair??"")),color:style?.frameLineColors?.[index]||style?.frameColor||"primary"}));
}

export function normalizeStyle(input = {}) {
  const marker = (value, fallback) => typeof value === "string" && value.length <= 80 && !/[\r\n\u0000-\u001f]/u.test(value) ? value : fallback;
  return {
    dialogueStart: marker(input?.dialogueStart,"—"),
    dialogueEnd: marker(input?.dialogueEnd,""),
    thoughtStart: marker(input?.thoughtStart,"«"),
    thoughtEnd: marker(input?.thoughtEnd,"»"),
    useFlair: input?.useFlair === true,
    actionItalic: input?.actionItalic !== false,
    frame: cleanFrame(input?.frame),
    frameAlign: ["left","center","right"].includes(input?.frameAlign)?input.frameAlign:"left",
    frameColor: colorRef(input?.frameColor,"primary"),
    frameLineColors: Array.isArray(input?.frameLineColors)?input.frameLineColors.slice(0,12).map(c=>colorRef(c,"")):[],
    titleEffect: effect(input?.titleEffect,"bold"),
    actionEffect: effect(input?.actionEffect,input?.actionItalic===false?"plain":"italic"),
    thoughtEffect: effect(input?.thoughtEffect,"italic"),
    dialogueEffect: effect(input?.dialogueEffect,"plain"),
    textEffect: effect(input?.textEffect,"plain"),
    titleColor: colorRef(input?.titleColor,"primary"),
    actionColor: colorRef(input?.actionColor,"foreground"),
    thoughtColor: colorRef(input?.thoughtColor,"muted"),
    textColor: colorRef(input?.textColor,"foreground"),
    dialogueColor: colorRef(input?.dialogueColor,"accent")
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
  const flat = input[0]?.kind === "whatsapp";
  const result = input.map((block,index) => {
    if (block?.kind === "image") {
      if (!allowMedia || !Number.isSafeInteger(block.mediaId) || block.mediaId <= 0 || mediaIds.has(block.mediaId) || mediaIds.size >= 8 || typeof block.text !== "string" || block.text.length > 300) throw new Error("Imagen inválida");
      mediaIds.add(block.mediaId);
      return {kind:"image",mediaId:block.mediaId,text:block.text};
    }
    if (block?.kind === "whatsapp") {
      if (!flat || index !== 0 || typeof block.text !== "string" || !block.text.trim() || (block.literal !== undefined && typeof block.literal !== "boolean")) throw new Error("Texto plano inválido");
      size += block.text.length;
      return {kind:"whatsapp",text:block.text,literal:block.literal===true};
    }
    if (flat) throw new Error("El modo plano no admite bloques estructurados");
    if (!["action","dialogue","thought","text","title"].includes(block?.kind) || typeof block.text !== "string" || !block.text.trim()) throw new Error("Bloque inválido");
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
export function liveStyle(saved, character, currentSettings) {
  if (!character) return saved;
  const settings = normalizeStyle({...saved, dialogueStart: saved?.customDialogueStart ?? (saved?.useFlair ? "—" : saved?.dialogueStart)});
  // Decorative header follows the current character settings, like flair/palette.
  // Narrative text effects remain the author's published choices.
  const current=currentSettings==null?null:normalizeStyle(currentSettings);
  return snapshotStyle(character,current?{...settings,frame:current.frame,frameAlign:current.frameAlign,frameColor:current.frameColor,frameLineColors:current.frameLineColors}:settings);
}
