import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff, Fingerprint } from "lucide-react";
import { BrandBar } from "@/components/brand-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { friendlyPasskeyError, hasBiometricUnlock } from "@/lib/biometric";
import { SUPABASE_KEY, SUPABASE_URL, supabase, useAuth } from "@/lib/cloud";
import { loadBodyEntries } from "@/lib/body";
import { loadHiddenHistory } from "@/lib/history-hidden";
import { loadCustomExercises } from "@/lib/custom-exercises";
import { requestSync, useSyncStatus } from "@/lib/sync";
import { cn } from "@/lib/utils";

function Splash({ text }: { text: string }) {
  return (
    <main className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-7 bg-[#0c0b0a] px-8 pb-28">
      <img
        src="/icon-512.png"
        alt="Forja de Treinos"
        className="w-[80vw] max-w-[360px] rounded-[22%] shadow-[0_24px_60px_rgba(0,0,0,0.55)]"
      />
      <p className="text-[24px] text-[#9a9086]">{text}</p>
    </main>
  );
}

function friendlyError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login")) return "E-mail ou senha incorretos.";
  if (m.includes("not confirmed")) return "Confirme seu e-mail (link enviado por mensagem) antes de entrar.";
  if (m.includes("already registered")) return "Esse e-mail já tem conta — use Entrar.";
  if (m.includes("password") && m.includes("6")) return "A senha precisa ter pelo menos 6 caracteres.";
  if (m.includes("rate limit")) return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  if (m.includes("fetch") || m.includes("network")) return "Sem conexão com a internet.";
  return message;
}

const SIGNUP_ERRORS: Record<string, string> = {
  invite_required: "O cadastro é só por convite. Peça um link de convite.",
  invite_invalid: "Convite inválido, já usado ou expirado. Peça um novo.",
  email_exists: "Esse e-mail já tem conta — use Entrar.",
  invalid_email: "E-mail inválido. Confira o endereço.",
  weak_password: "A senha precisa ter de 6 a 72 caracteres.",
  rate_limited: "Muitas tentativas seguidas. Aguarde alguns minutos.",
};

// Convite vem no link: https://.../?convite=inv_...
function inviteFromLink(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("convite") ?? "";
}

function LoginForm() {
  const [invite, setInvite] = useState(inviteFromLink);
  const [mode, setMode] = useState<"in" | "up">(() => (inviteFromLink() ? "up" : "in"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [canBiometric, setCanBiometric] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);

  const creating = mode === "up";

  useEffect(() => {
    let alive = true;
    void hasBiometricUnlock().then((ok) => {
      if (alive) setCanBiometric(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function handleBiometric() {
    setBioBusy(true);
    setMessage(null);
    try {
      const { error } = await supabase.auth.signInWithPasskey();
      if (error) {
        const text = friendlyPasskeyError(error);
        if (text) setMessage({ kind: "error", text });
      }
    } catch (err) {
      setMessage({ kind: "error", text: friendlyError(err instanceof Error ? err.message : String(err)) });
    } finally {
      setBioBusy(false);
    }
  }

  function switchMode(next: "in" | "up") {
    setMode(next);
    setMessage(null);
    setRepeat("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) {
      setMessage({ kind: "error", text: "Preencha o e-mail e a senha." });
      return;
    }
    if (creating && password.length < 6) {
      setMessage({ kind: "error", text: "A senha precisa ter pelo menos 6 caracteres." });
      return;
    }
    if (creating && password !== repeat) {
      setMessage({ kind: "error", text: "As duas senhas não são iguais. Digite de novo." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const creds = { email: email.trim(), password };
      if (creating) {
        // Cadastro só por convite: a conta é criada pelo servidor, já confirmada.
        const res = await fetch(`${SUPABASE_URL}/functions/v1/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
          body: JSON.stringify({ email: creds.email, password, invite: invite.trim() }),
        });
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        if (!res.ok) {
          setMessage({ kind: "error", text: SIGNUP_ERRORS[body.code ?? ""] ?? "Não foi possível criar a conta agora. Tente de novo." });
          return;
        }
      }
      const { error } = await supabase.auth.signInWithPassword(creds);
      if (error) setMessage({ kind: "error", text: friendlyError(error.message) });
      else if (creating) window.history.replaceState(null, "", window.location.pathname);
    } catch (err) {
      setMessage({ kind: "error", text: friendlyError(err instanceof Error ? err.message : String(err)) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="px-5 pb-16 pt-24">
      <div className="flex flex-col items-center text-center">
        <img
          src="/artha-logo.png"
          alt="ARTHA"
          className="h-28 w-auto drop-shadow-[0_8px_20px_rgba(0,0,0,0.45)]"
        />
        <BrandBar className="mt-5 w-full" />
        <p className="mt-3 max-w-sm text-[24px] leading-snug text-muted-foreground">
          Seus treinos guardados na nuvem, com acesso só seu.
        </p>
      </div>

      {canBiometric && !creating && (
        <div className="mt-8">
          <Button
            type="button"
            onClick={() => void handleBiometric()}
            disabled={bioBusy}
            className="h-16 w-full gap-2 text-[24px]"
          >
            <Fingerprint className="size-7" />
            {bioBusy ? "Confirme a biometria…" : "Entrar com biometria"}
          </Button>
          <div className="mt-5 flex items-center gap-3 text-[21px] text-faint">
            <span className="h-px flex-1 bg-border" />
            ou
            <span className="h-px flex-1 bg-border" />
          </div>
        </div>
      )}

      <div className={cn("rounded-2xl bg-card p-5 shadow-[0_0_0_1px_rgba(244,239,232,0.08)]", canBiometric && !creating ? "mt-5" : "mt-8")}>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {(
            [
              { value: "in", label: "Entrar" },
              { value: "up", label: "Cadastro" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => switchMode(opt.value)}
              className={cn(
                "min-h-14 rounded-md text-[24px] font-medium transition-colors duration-150",
                mode === opt.value ? "bg-foreground text-background" : "text-muted-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <p className="mt-5 text-[24px] leading-snug text-muted-foreground">
          {creating
            ? "Primeiro acesso: crie seu usuário e uma senha. Geovanil e Vânia usam o mesmo e-mail para dividir o mesmo diário."
            : "Digite o e-mail e a senha que você criou no cadastro (primeiro acesso)."}
        </p>

        <form onSubmit={(e) => void submit(e)} className="mt-5 flex flex-col gap-5">
          <div className="space-y-1.5">
            <Label htmlFor="email">E-mail (seu usuário)</Label>
            <Input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="voce@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="senha">Senha</Label>
            <div className="relative">
              <Input
                id="senha"
                type={show ? "text" : "password"}
                autoComplete={creating ? "new-password" : "current-password"}
                placeholder={creating ? "Mínimo 6 caracteres" : "Sua senha"}
                className="pr-14"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setShow((v) => !v)}
                aria-label={show ? "Esconder senha" : "Mostrar senha"}
                className="absolute inset-y-0 right-0 flex w-14 items-center justify-center text-muted-foreground"
              >
                {show ? <EyeOff className="size-6" /> : <Eye className="size-6" />}
              </button>
            </div>
          </div>

          {creating && (
            <div className="space-y-1.5">
              <Label htmlFor="convite">Código de convite</Label>
              <Input
                id="convite"
                type="text"
                autoComplete="off"
                placeholder="inv_..."
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
              />
            </div>
          )}

          {creating && (
            <div className="space-y-1.5">
              <Label htmlFor="repetir">Repita a senha</Label>
              <Input
                id="repetir"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Digite a senha de novo"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
              />
            </div>
          )}

          {message && (
            <p
              role="alert"
              className={cn(
                "rounded-lg px-4 py-3 text-[24px] leading-snug",
                message.kind === "error" ? "bg-danger/10 text-danger" : "bg-ok/10 text-ok",
              )}
            >
              {message.text}
            </p>
          )}

          <Button type="submit" disabled={busy} className="h-14 text-[24px]">
            {busy ? "Aguarde…" : creating ? "Criar minha conta" : "Entrar"}
          </Button>
        </form>
      </div>
    </main>
  );
}

// Marcado quando este módulo carrega (praticamente o instante em que o app
// abre) — não no mount de cada componente, pra todo lugar que pergunta
// "já passou o tempo mínimo do Splash?" concordar com o mesmo relógio.
const splashOpenedAt = Date.now();
const MIN_SPLASH_MS = 1500;

/** True só depois que o Splash já ficou visível por MIN_SPLASH_MS. */
function useMinSplashElapsed(): boolean {
  const [elapsed, setElapsed] = useState(() => Date.now() - splashOpenedAt >= MIN_SPLASH_MS);
  useEffect(() => {
    if (elapsed) return;
    const remaining = MIN_SPLASH_MS - (Date.now() - splashOpenedAt);
    const timer = setTimeout(() => setElapsed(true), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [elapsed]);
  return elapsed;
}

/**
 * True enquanto a tela mostra o Splash (ícone grande) — nesses momentos o
 * logo fixo da ARTHA no topo (TopControls) some, pra não duplicar o símbolo
 * na mesma tela. Nas demais telas (login, app) o topo continua normal.
 * Fica true por pelo menos MIN_SPLASH_MS, mesmo que login/sincronização
 * terminem antes — pra dar tempo de ver o ícone.
 */
export function useSplashActive(): boolean {
  const { ready, userId } = useAuth();
  const sync = useSyncStatus();
  const minElapsed = useMinSplashElapsed();
  if (!ready || !minElapsed) return true;
  return Boolean(userId) && !sync.firstDone && sync.state !== "error";
}

/** Exige login e so libera o app depois da primeira sincronizacao com a nuvem. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  const sync = useSyncStatus();
  const splashActive = useSplashActive();

  useEffect(() => {
    if (userId) {
      requestSync(0);
      void loadCustomExercises();
      void loadBodyEntries();
      void loadHiddenHistory();
    }
  }, [userId]);

  if (splashActive) {
    // Um texto so durante toda a abertura (carregar + sincronizar): trocar o texto no meio
    // parecia uma segunda tela de abertura.
    return <Splash text="Carregando e sincronizando…" />;
  }
  if (!userId) return <LoginForm />;

  return (
    <>
      {sync.state === "error" && (
        <p className="relative z-10 bg-warn/10 px-5 py-2 pr-40 text-[24px] text-warn">
          Sem conexão com a nuvem — o que você registrar fica guardado e é enviado depois.
        </p>
      )}
      {children}
    </>
  );
}
