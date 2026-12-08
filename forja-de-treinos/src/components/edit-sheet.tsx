import { useEffect, useState } from "react";
import { X } from "lucide-react";

export type EditField = { key: string; label: string; value: string; placeholder?: string };

/**
 * Janela que sobe da base para corrigir nomes (aparelho, atleta, tipo de treino...).
 * Cada campo e um botao integral: o nome numa faixa mais escura e o texto embaixo.
 */
export function EditSheet({
  open,
  title,
  hint,
  fields,
  onSave,
  onClose,
}: {
  open: boolean;
  title: string;
  hint?: string;
  fields: EditField[];
  onSave: (values: Record<string, string>) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setValues(Object.fromEntries(fields.map((f) => [f.key, f.value])));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // so reabre com os valores de agora quando a janela abre
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="glass-card flex max-h-[78dvh] w-full max-w-lg flex-col !rounded-b-none p-5"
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

        <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
          {fields.map((f) => (
            <label key={f.key} className="fuse block">
              <span className="fuse-label">{f.label}</span>
              <span className="fuse-body block">
                <input
                  value={values[f.key] ?? ""}
                  placeholder={f.placeholder}
                  onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                  onKeyDown={(e) => {
                    // a janela mora dentro do formulario do treino: Enter salva aqui e nao envia o treino
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onSave(values);
                    }
                  }}
                  className="h-14 w-full bg-transparent px-3 text-[24px] text-foreground outline-none placeholder:text-faint"
                />
              </span>
            </label>
          ))}
        </div>

        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onClose} className="btn-3d h-14 flex-1 text-[24px]">
            Cancelar
          </button>
          <button
            type="button"
            data-on="true"
            onClick={() => onSave(values)}
            className="seg-item h-14 flex-1 text-[24px] font-semibold"
          >
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}
