import {
  ChromeButton,
  PageContainer,
  TopBar,
} from "@/components/glass"
import { Input } from "@/components/ui/input"
import { useAdminLogin } from "@/lib/api"
import { KeyRound, RotateCcw } from "lucide-react"
import { useId, useState, type FormEvent, type ReactElement } from "react"

export interface AdminLoginProps {
  /** 登录成功后由路由决定去哪。 */
  onAuthenticated: () => void
}

/**
 * 管理员登录。
 *
 * 只有一个密码框：密码来自服务端环境变量，登录成功换一个 HttpOnly 会话 cookie。
 * 前端不保存、也读不到任何凭据——所以这里没有「记住我」，也不需要。
 */
export function AdminLogin({ onAuthenticated }: AdminLoginProps): ReactElement {
  const passwordId = useId()
  const [password, setPassword] = useState("")
  const login = useAdminLogin()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!password.trim() || login.isPending) return
    login.mutate(password, {
      onSuccess: () => {
        setPassword("")
        onAuthenticated()
      },
    })
  }

  let error: string | null = null
  if (login.isError) {
    switch (login.error.kind) {
      case "invalid":
        error = "密码没有通过校验。"
        break
      case "http":
        error =
          login.error.status === 429
            ? "尝试次数过多，等几分钟再试。"
            : `登录失败（HTTP ${login.error.status}）。`
        break
      case "network":
        error = "连不上归档服务，请检查网络后重试。"
        break
      default:
        // 401 会被归成 http；这里覆盖剩下的解析/缺失错误
        error = `登录失败（${login.error.message}）。`
        break
    }
  }

  return (
    <>
      <TopBar />
      <PageContainer>
        <div className="mx-auto w-full max-w-md pt-8 sm:pt-16">
          <div className="material rounded-3xl p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-2xl bg-fill text-label-secondary">
                <KeyRound className="size-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-title-2 text-label">管理员登录</h1>
                <p className="mt-0.5 text-footnote text-label-secondary">
                  公开站点是只读的；这里可以维护主播归属、撤回或恢复场次。
                </p>
              </div>
            </div>

            <form className="mt-6 flex flex-col gap-3" onSubmit={submit} role="form">
              <label htmlFor={passwordId} className="text-footnote text-label-secondary">
                密码
              </label>
              <Input
                id={passwordId}
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="服务端配置的管理员密码"
                autoComplete="current-password"
                autoFocus
                // 密码框不 trim：密码里的空格也是密码的一部分
              />
              {error ? (
                <p role="alert" className="text-footnote text-danger">
                  {error}
                </p>
              ) : null}
              <ChromeButton
                type="submit"
                variant="primary"
                size="lg"
                icon={login.isPending ? undefined : <RotateCcw className="hidden" />}
                disabled={login.isPending || password.length === 0}
                className="mt-1"
              >
                {login.isPending ? "登录中…" : "登录"}
              </ChromeButton>
            </form>

            <p className="mt-5 text-caption text-label-tertiary">
              会话保存在 HttpOnly cookie 里，12 小时后过期；退出登录即可立刻失效。
            </p>
          </div>
        </div>
      </PageContainer>
    </>
  )
}
