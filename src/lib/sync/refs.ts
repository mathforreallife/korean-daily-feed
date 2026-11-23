// Item refs: 'word:w0001' → { item_type: 'word', item_id: 'w0001' }.

export type ItemType = 'word' | 'grammar' | 'jamo' | 'myword';

export interface ItemKey {
  item_type: ItemType;
  item_id: string;
}

const ITEM_TYPES: readonly ItemType[] = ['word', 'grammar', 'jamo', 'myword'];

function isItemType(value: string): value is ItemType {
  return (ITEM_TYPES as readonly string[]).includes(value);
}

/** Parse a ref, or null when it is not '<word|grammar|jamo|myword>:<id>'. */
export function parseRef(ref: string): ItemKey | null {
  const i = ref.indexOf(':');
  if (i <= 0) return null;
  const type = ref.slice(0, i);
  const id = ref.slice(i + 1).trim();
  if (!isItemType(type) || id.length === 0) return null;
  return { item_type: type, item_id: id };
}

export function toRef(key: ItemKey): string {
  return `${key.item_type}:${key.item_id}`;
}
