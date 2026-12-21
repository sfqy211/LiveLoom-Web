import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, type FormEvent } from "react"
import { ChromeButton, MaterialCard, StateView } from "@/components/glass"
import { Input } from "@/components/ui/input"
import { defaultClient as api } from "@/lib/api/client"
import type { DefaultRoom } from "@/lib/api/schemas"

const queryKey = ["admin", "default-rooms"]

export function DefaultRoomsPanel() {
  const client = useQueryClient()
  const rooms = useQuery({ queryKey, queryFn: api.defaultRooms })
  const [editing, setEditing] = useState<DefaultRoom | null>(null)
  const [error, setError] = useState("")
  const save = useMutation({
    mutationFn: api.saveDefaultRoom,
    onSuccess: () => client.invalidateQueries({ queryKey }),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const roomId = String(fields.get("room_id")).trim()
    if (!editing && rooms.data?.rooms.some((room) => room.room_id === roomId)) {
      setError("房间已在列表中，请直接编辑。")
      return
    }
    setError("")
    save.mutate({
      room_id: roomId,
      remark: String(fields.get("remark")).trim() || null,
      enabled: editing?.enabled ?? true,
    }, {
      onSuccess: () => {
        setEditing(null)
        form.reset()
      },
    })
  }

  if (rooms.isPending) return <StateView state="loading" rows={3} />
  if (rooms.isError) {
    return <StateView state="error" title="默认房间加载失败" action={
      <ChromeButton onClick={() => void rooms.refetch()}>重试</ChromeButton>
    } />
  }

  return (
    <MaterialCard>
      <h2 className="text-body font-semibold">默认采集房间</h2>
      <p className="mt-1 text-footnote text-label-secondary">
        开启同步的节点会在下次同步时接收变更。停用后，节点会停止采集由中心站添加的对应房间。
      </p>
      <form key={editing?.room_id ?? "new"} className="my-4 flex flex-wrap items-center gap-2" onSubmit={submit}>
        <Input className="w-40" name="room_id" aria-label="房间号" placeholder="房间号" inputMode="numeric"
          pattern="[1-9][0-9]{0,18}" required readOnly={!!editing} defaultValue={editing?.room_id} />
        <Input className="min-w-36 flex-1" name="remark" aria-label="房间备注" placeholder="备注（可选）"
          maxLength={128} defaultValue={editing?.remark ?? ""} />
        <ChromeButton type="submit" variant="primary" disabled={save.isPending}>
          {editing ? "保存备注" : "添加房间"}
        </ChromeButton>
        {editing && <ChromeButton disabled={save.isPending} onClick={() => setEditing(null)}>取消</ChromeButton>}
      </form>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {save.isError && <p role="alert" className="text-danger">保存失败，请检查房间号和备注后重试。</p>}
      {rooms.data.rooms.length === 0 && <p className="text-subhead text-label-secondary">尚未添加默认房间</p>}
      <ul className="divide-y divide-separator">
        {rooms.data.rooms.map((room) => (
          <li key={room.room_id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="min-w-24 flex-1 break-all text-subhead">
              <strong className="mr-3 tabular-nums">{room.room_id}</strong>{room.remark}
            </span>
            <span className="text-footnote text-label-secondary">{room.enabled ? "已启用" : "已停用"}</span>
            <ChromeButton size="sm" disabled={save.isPending} onClick={() => {
              setError("")
              setEditing(room)
            }}>编辑</ChromeButton>
            <ChromeButton size="sm" disabled={save.isPending || !!editing}
              onClick={() => save.mutate({ ...room, enabled: !room.enabled })}>
              {room.enabled ? "停用" : "启用"}
            </ChromeButton>
          </li>
        ))}
      </ul>
    </MaterialCard>
  )
}
