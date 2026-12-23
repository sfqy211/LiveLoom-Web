import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChromeButton, MaterialCard, StateView } from "@/components/glass"
import { Input } from "@/components/ui/input"
import { defaultClient as api } from "@/lib/api/client"
import type { Account } from "@/lib/api/schemas"
import { useState, type FormEvent } from "react"

const roles = { contributor: "贡献者", admin: "管理员", super_admin: "超级管理员" }

export function AccountLabel({ account }: { account: Account }) {
  return (
    <p className="mt-1 break-all text-footnote text-label-secondary">
      {account.username} · {roles[account.role]}
    </p>
  )
}

function RoleSelect({
  role,
  onSelect,
  disabled,
}: {
  role: Account["role"]
  onSelect: (role: Account["role"]) => void
  disabled?: boolean
}) {
  return (
    <select
      className="chrome-select h-10 px-3 text-subhead"
      aria-label="角色"
      disabled={disabled}
      value={role}
      onChange={(e) => onSelect(e.target.value as Account["role"])}
    >
      {Object.entries(roles).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  )
}

function AccountRow({ account, self }: { account: Account; self: boolean }) {
  const [role, setRole] = useState(account.role)
  const client = useQueryClient()
  const update = useMutation({
    mutationFn: () => api.changeRole(account.id, role),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "accounts"] }),
  })
  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <span className="min-w-0 flex-1 break-all text-subhead font-semibold">{account.username}</span>
      {self ? (
        <span className="text-footnote text-label-secondary">当前账号 · {roles[account.role]}</span>
      ) : (
        <>
          <RoleSelect role={role} onSelect={setRole} disabled={update.isPending} />
          <ChromeButton
            size="sm"
            disabled={update.isPending || role === account.role}
            onClick={() => update.mutate()}
          >
            保存
          </ChromeButton>
        </>
      )}
      {update.isError && (
        <span role="alert" className="text-danger">
          角色更新失败
        </span>
      )}
    </div>
  )
}

export function AccountsPanel({ account }: { account: Account }) {
  const [role, setRole] = useState<Account["role"]>("contributor")
  const client = useQueryClient()
  const accounts = useQuery({ queryKey: ["admin", "accounts"], queryFn: api.accounts })
  const invite = useMutation({ mutationFn: api.invite, gcTime: 0 })
  const create = useMutation({
    mutationFn: api.createAccount,
    gcTime: 0,
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "accounts"] }),
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    create.mutate(
      { username: String(data.get("username")), password: String(data.get("password")), role },
      {
        onSuccess: () => {
          form.reset()
          setRole("contributor")
        },
      },
    )
  }
  return (
    <div className="grid gap-4">
      <MaterialCard className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-body font-semibold">创建账号</h2>
          <ChromeButton variant="glass" onClick={() => invite.mutate()} disabled={invite.isPending}>
            生成贡献者邀请码
          </ChromeButton>
        </div>
        {invite.data && (
          <p className="break-all text-footnote" role="status">
            录制端一次性邀请码（24 小时内有效）{" "}
            <code className="select-all text-tint">{invite.data.code}</code>
          </p>
        )}
        {invite.isError && (
          <p role="alert" className="text-danger">
            生成邀请码失败
          </p>
        )}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="grid flex-1 basis-48 gap-1 text-footnote">
            用户名
            <Input
              name="username"
              autoComplete="off"
              minLength={2}
              maxLength={40}
              required
              placeholder="2–40 个字符"
            />
          </label>
          <label className="grid flex-1 basis-48 gap-1 text-footnote">
            初始密码
            <Input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              placeholder="至少 12 位"
            />
          </label>
          <RoleSelect role={role} onSelect={setRole} />
          <ChromeButton type="submit" variant="primary" disabled={create.isPending}>
            创建账号
          </ChromeButton>
        </form>
        {create.isError && (
          <p role="alert" className="text-danger">
            创建失败，请检查用户名是否重复或格式有误。
          </p>
        )}
        {create.isSuccess && <p role="status">已创建账号 {create.data.username}</p>}
      </MaterialCard>
      <MaterialCard className="divide-y divide-separator">
        <p className="pb-3 text-footnote text-label-secondary">更改角色并保存后，该账号需要重新登录。</p>
        {accounts.isPending && <p role="status">正在加载账号…</p>}
        {accounts.isError && <p role="alert">账号列表加载失败。</p>}
        {accounts.data?.accounts.map((item) => (
          <AccountRow key={item.id + item.role} account={item} self={item.id === account.id} />
        ))}
      </MaterialCard>
    </div>
  )
}

export function DevicesPanel() {
  const client = useQueryClient()
  const devices = useQuery({ queryKey: ["admin", "devices"], queryFn: api.devices })
  const pair = useMutation({
    mutationFn: api.pairDevice,
    gcTime: 0,
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "devices"] }),
  })
  const revoke = useMutation({
    mutationFn: api.revokeDevice,
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "devices"] }),
  })
  if (devices.isPending) return <StateView state="loading" rows={3} />
  if (devices.isError) return <p role="alert">设备列表加载失败。</p>
  return (
    <MaterialCard className="divide-y divide-separator">
      <div className="pb-4">
        <h2 className="mb-2 text-body font-semibold">为当前账号添加录制设备</h2>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            pair.mutate(String(new FormData(form).get("name")).trim(), { onSuccess: () => form.reset() })
          }}
        >
          <Input
            className="max-w-sm"
            name="name"
            aria-label="设备名称"
            required
            maxLength={80}
            placeholder="设备名称，例如书房电脑"
          />
          <ChromeButton type="submit" variant="primary" disabled={pair.isPending}>
            生成设备凭据
          </ChromeButton>
        </form>
        {pair.data && (
          <div role="status" className="mt-3 grid justify-items-start gap-2 text-footnote">
            <p>将以下凭据填入「{pair.data.name}」的录制端。关闭后无法再次查看。</p>
            <code className="break-all select-all text-tint">{pair.data.token}</code>
            <ChromeButton size="sm" onClick={() => pair.reset()}>
              已保存，关闭
            </ChromeButton>
          </div>
        )}
        {pair.isError && <p role="alert">创建设备失败，请检查设备名称。</p>}
      </div>
      {revoke.isError && <p role="alert">设备凭据撤销失败。</p>}
      {devices.data.devices.map((device) => (
        <div className="flex flex-wrap items-center gap-3 py-3" key={device.id}>
          <div className="min-w-0 flex-1">
            <p className="break-all font-semibold">
              {device.name} · {device.username ?? "独立节点"}
            </p>
            <p className="text-footnote text-label-secondary">
              弹幕 {device.batches} 批
              {device.subtitle_batches != null && ` · 字幕 ${device.subtitle_batches} 批`}
              {device.analysis_reports != null && ` · AI 报告 ${device.analysis_reports} 份`}
              {" · "}{new Date(device.created_at_ms).toLocaleString()}
            </p>
            <p className="break-all text-caption text-label-tertiary select-all">{device.id}</p>
          </div>
          {device.revoked_at_ms ? (
            <span className="text-footnote text-label-secondary">已撤销</span>
          ) : (
            <ChromeButton
              disabled={revoke.isPending}
              size="sm"
              onClick={() => {
                if (window.confirm("撤销后，这台设备需要重新获取凭据才能上传。确认撤销？")) {
                  if (pair.data?.id === device.id) pair.reset()
                  revoke.mutate(device.id)
                }
              }}
            >
              撤销凭据
            </ChromeButton>
          )}
        </div>
      ))}
    </MaterialCard>
  )
}

const actions: Record<string, string> = {
  login: "登录",
  setup: "首次初始化",
  create_account: "创建账号",
  change_role: "变更角色",
  change_password: "修改密码",
  invite: "邀请贡献者",
  add_device: "关联设备",
  register_device_account: "录制端注册",
  revoke_device: "撤销设备凭据",
  enable_default_room: "保存默认房间（启用）",
  disable_default_room: "保存默认房间（停用）",
  publish_announcement: "发布公告",
  edit_announcement: "编辑公告",
  delete_announcement: "删除公告",
  edit_profile: "编辑主播资料",
  withdraw_session: "撤回场次",
  restore_session: "恢复场次",
  include_submission: "重新合并提交",
  exclude_submission: "撤回提交",
}

export function AuditPanel() {
  const log = useQuery({ queryKey: ["admin", "audit"], queryFn: api.audit, staleTime: 0 })
  if (log.isPending) return <StateView state="loading" rows={3} />
  if (log.isError) return <p role="alert">操作日志加载失败。</p>
  return (
    <MaterialCard className="divide-y divide-separator">
      <h2 className="pb-3 font-semibold">最近 100 条操作</h2>
      {log.data.items.map((item, index) => (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-footnote" key={index}>
          <time className="tabular-nums text-label-secondary">{new Date(item.at_ms).toLocaleString()}</time>
          <span className="break-all font-semibold">{item.username}</span>
          <span>{actions[item.action] ?? item.action}</span>
          <span className="break-all text-label-secondary">
            {item.target === "contributor" ? roles.contributor : item.target}
          </span>
        </div>
      ))}
    </MaterialCard>
  )
}

export function PasswordPanel({ onChanged }: { onChanged: () => void }) {
  const change = useMutation({ mutationFn: api.changePassword, gcTime: 0, onSuccess: onChanged })
  return (
    <MaterialCard className="max-w-lg">
      <form
        className="grid gap-4 text-footnote"
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          change.mutate({
            current_password: String(data.get("current")),
            password: String(data.get("password")),
          })
        }}
      >
        <label className="grid gap-2">
          当前密码
          <Input name="current" type="password" required autoComplete="current-password" />
        </label>
        <label className="grid gap-2">
          新密码
          <Input
            name="password"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            placeholder="至少 12 位"
          />
        </label>
        <p className="text-label-secondary">
          修改密码后，所有浏览器会话将退出。录制设备凭据可在设备页单独撤销。
        </p>
        {change.isError && (
          <p role="alert" className="text-danger">
            修改失败，请检查当前密码和新密码。
          </p>
        )}
        <ChromeButton type="submit" variant="primary" disabled={change.isPending}>
          修改密码并退出
        </ChromeButton>
      </form>
    </MaterialCard>
  )
}
