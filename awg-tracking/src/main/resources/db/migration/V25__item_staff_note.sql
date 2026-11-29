-- Staff-only comment per ornament (owner, 2026-11-29). The customer never sees it; order_item.note stays the customer's note.
ALTER TABLE order_item ADD COLUMN staff_note VARCHAR(1000);
