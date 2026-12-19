import { useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type SuggestionOption = { label: string; count?: number; deletable?: boolean };

/**
 * Janela que sobe da base com o historico (grupos musculares, notas...) em
 * botoes: um toque marca/desmarca e o resultado ja vai para o campo. Fica
 * aberta para marcar varios de uma vez; "Pronto" fecha.
 */
export function SuggestionSheet({
  open,
  onClose,
  title,
  hint,
  options,
  isSelected,
  onToggle,
  emptyText,
  toggle,
  onDelete,
  onEdit,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  hint?: string;
  options: SuggestionOption[];
  isSelected: (label: string) => boolean;
  onToggle: (label: string) => void;
  emptyText: string;
  /** Botao opcional acima da lista (ex.: "Ver todos"). */
  toggle?: { label: string; onToggle: () => void };
  /** Mostra uma lixeira em cada item: tira o item da lista de historico (nao apaga nenhum treino). */
  onDelete?: (label: string) => void;
  /** Mostra um lapis em cada item: corrige o nome em tudo (historico e treinos salvos). */
  onEdit?: (label: string) => void;
  /** Botãozinho "Incluir": cria um item novo e já marca. */
  onAdd?: { label?: string; onAdd: () => void };
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;

  return (
    <div className="fixed inset-0 z-[75] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="glass-card flex max-h-[78dvh] w-full max-w-lg flex-col !rounded-b-none bg-[var(--color-card)] p-5"
        style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))", background: "var(--color-card)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-2xl">{title}</p>
            {hint && <p className="mt-0.5 text-[18px] text-faint">{hint}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="btn-3d flex size-11 shrink-0 items-center justify-center rounded-full"
          >
            <X className="size-5" />
          </button>
        </div>

        {(toggle || onAdd) && (
          <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2">
            {toggle && (
              <button
                type="button"
                onClick={toggle.onToggle}
                className="rounded-full px-4 py-1.5 text-[20px] font-medium text-accent ring-1 ring-accent/50"
              >
                {toggle.label}
              </button>
            )}
            {onAdd && (
              <button
                type="button"
                onClick={onAdd.onAdd}
                className="btn-3d inline-flex min-h-9 items-center gap-1 px-3 text-[18px] font-medium"
              >
                <Plus className="size-4" />
                {onAdd.label ?? "Incluir"}
              </button>
            )}
          </div>
        )}
        {options.length > 6 && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar…"
            className="mt-3 h-12 w-full shrink-0 rounded-xl bg-muted px-4 text-[20px] text-foreground outline-none placeholder:text-faint"
          />
        )}

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {shown.length === 0 ? (
            <p className="py-6 text-center text-[20px] text-faint">{emptyText}</p>
          ) : (
            <ul className="flex flex-wrap gap-3.5 pb-1">
              {shown.map((o) => {
                const on = isSelected(o.label);
                return (
                  <li key={o.label} className="max-w-full">
                    <span
                      data-on={on}
                      className="pill-3d inline-flex max-w-full items-stretch"
                    >
                      <button
                        type="button"
                        onClick={() => onToggle(o.label)}
                        className={cn(
                          "flex min-h-16 min-w-0 items-center gap-2 py-1 pl-6 text-left text-[32px] font-medium leading-tight",
                          (onDelete || onEdit) && o.deletable !== false ? "pr-2" : "pr-6",
                        )}
                      >
                        {on && <Check className="size-6 shrink-0" strokeWidth={3} />}
                        <span className="min-w-0 break-words">{o.label}</span>
                      </button>
                      {onEdit && o.deletable !== false && (
                        <button
                          type="button"
                          aria-label={`Corrigir o nome de ${o.label}`}
                          title="Corrigir o nome"
                          onClick={() => onEdit(o.label)}
                          className="flex w-12 shrink-0 items-center justify-center text-faint opacity-90 active:text-accent"
                        >
                          <Pencil className="size-6" />
                        </button>
                      )}
                      {onDelete && o.deletable !== false && (
                        <button
                          type="button"
                          aria-label={`Tirar ${o.label} do histórico`}
                          title="Tirar do histórico"
                          onClick={() => onDelete(o.label)}
                          className="flex w-14 shrink-0 items-center justify-center rounded-r-full text-faint opacity-90 active:text-danger"
                        >
                          <Trash2 className="size-6" />
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          data-on="true"
          className="seg-item mt-4 h-14 w-full text-[24px] font-semibold"
        >
          Pronto
        </button>
      </div>
    </div>
  );
}
