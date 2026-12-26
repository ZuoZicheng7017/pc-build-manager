import type { ServerResponse } from 'node:http'

interface Client {
  res: ServerResponse
  clientId: string
  accountId: number
}

const clients = new Set<Client>()

export function addEventClient(client: Client): () => void {
  clients.add(client)
  const leave = () => {
    if (!clients.delete(client)) return
    broadcast(client.accountId, 'presence', { online: onlineClientCount(client.accountId) })
  }
  client.res.on('close', leave)
  broadcast(client.accountId, 'presence', { online: onlineClientCount(client.accountId) })
  return leave
}

export function onlineClientCount(accountId: number): number {
  let count = 0
  for (const c of clients) if (c.accountId === accountId) count++
  return count
}

function broadcast(accountId: number, event: string, data: Record<string, unknown>): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const c of clients) {
    if (c.accountId !== accountId) continue
    try { c.res.write(payload) } catch { clients.delete(c) }
  }
}

/** 数据变更广播；origin 为发起请求的客户端 ID，用于避免自己刷新自己 */
export function emitDataChange(accountId: number, scope: string, origin = ''): void {
  broadcast(accountId, 'change', { scope, origin, at: Date.now(), online: onlineClientCount(accountId) })
}

export function startEventHeartbeat(): void {
  setInterval(() => {
    for (const c of clients) {
      try { c.res.write(`: ping ${Date.now()}\n\n`) } catch { clients.delete(c) }
    }
  }, 25_000).unref()
}
