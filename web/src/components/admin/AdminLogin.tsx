import { BrandMark, ChromeButton, GlassLayer, PageContainer, TopBar } from "@/components/glass"
import { Input } from "@/components/ui/input"
import { useAdminLogin } from "@/lib/api"
import { useState, type FormEvent } from "react"

export function AdminLogin({ setup }: { setup: boolean }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [setupKey, setSetupKey] = useState("")
  const login = useAdminLogin()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!username.trim() || !password || login.isPending) return
    login.mutate({
      username: username.trim(),
      password,
      ...(setup ? { setup_key: setupKey } : {}),
    })
  }

  function errorText() {
    switch (login.error?.status) {
      case 429:
        return "尝试次数过多，请稍后再试。"
      case 409:
        return "初始化已完成，请刷新页面后登录。"
      case 422:
        return "请检查用户名和密码格式。密码须与初始化密钥不同。"
      case 401:
        return setup ? "初始化密钥有误。" : "登录失败，请检查用户名和密码。"
      default:
        return "登录服务暂时不可用，请稍后重试。"
    }
  }

  return (
    <>
      <TopBar />
      <PageContainer>
        <div className="mx-auto w-full max-w-md pt-[clamp(1rem,10svh,7rem)]">
          <div className="login-sheet relative rounded-3xl p-6 sm:p-8">
            <GlassLayer frosted />
            <BrandMark className="mb-5 size-10 text-tint" />
            <h1 className="text-title-2 text-label">{setup ? "创建超级管理员" : "账号登录"}</h1>
            <p className="mt-2 text-footnote text-label-secondary">
              {setup
                ? "首次启动，请使用服务端 LIVELOOM_ADMIN_TOKEN 完成一次性初始化。"
                : "管理员和贡献者在此登录。浏览归档、收藏主播无需登录。"}
            </p>
            <form className="mt-6 grid gap-4 text-footnote text-label-secondary" onSubmit={submit}>
              {setup ? (
                <label className="grid gap-2">
                  初始化密钥
                  <Input
                    type="password"
                    value={setupKey}
                    autoComplete="off"
                    required
                    onChange={(event) => setSetupKey(event.target.value)}
                  />
                </label>
              ) : null}
              <label className="grid gap-2">
                用户名
                <Input
                  autoComplete="username"
                  required
                  maxLength={40}
                  minLength={2}
                  placeholder={setup ? "2–40 个字，可使用中英文、数字和 . _ -" : "输入用户名"}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
              </label>
              <label className="grid gap-2">
                密码
                <Input
                  type="password"
                  value={password}
                  required
                  minLength={setup ? 12 : undefined}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={setup ? "设置至少 12 位密码" : "输入密码"}
                  autoComplete={setup ? "new-password" : "current-password"}
                />
              </label>
              {login.isError && (
                <p role="alert" className="text-danger">
                  {errorText()}
                </p>
              )}
              <ChromeButton
                type="submit"
                variant="primary"
                size="lg"
                disabled={login.isPending || !username.trim() || !password || (setup && !setupKey)}
              >
                {login.isPending ? "正在提交…" : setup ? "创建并登录" : "登录"}
              </ChromeButton>
            </form>
            <p className="mt-5 text-caption text-label-tertiary">登录有效期为 12 小时。</p>
          </div>
        </div>
      </PageContainer>
    </>
  )
}
