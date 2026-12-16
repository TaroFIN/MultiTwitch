<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  GripVertical,
  ListVideo,
  LogIn,
  LogOut,
  MessageCircle,
  Plus,
  Radio,
  Search,
  Tv,
  Volume2,
  X,
} from '@lucide/vue'
import TwitchStreamPlayer from './components/TwitchStreamPlayer.vue'
import { useStreamSwap } from './useStreamSwap'

type Channel = {
  id: string
  login: string
  name: string
  game: string
  title: string
  viewers: number
  thumbnail: string
  streamId?: string
}

type Profile = {
  name: string
  login: string
  image: string
}

type Panel = 'channels' | 'chat'

const tileGap = 6
const tileBorder = 2
const minTileWidth = 400 + tileBorder
const minTileHeight = 300 + tileBorder
const followedRefreshInterval = 5_000
const profile = ref<Profile | null>(null)
const configured = ref<boolean | null>(null)
const followed = ref<Channel[]>([])
// Keep iframe nodes in insertion order. Moving them in the DOM can restart playback.
let nextPosition = 0
const streams = ref<(Channel & { fromFollowed: boolean; position: number })[]>([])
const orderedStreams = computed(() => [...streams.value].sort((a, b) => a.position - b.position))
const activeId = ref<string | null>(null)
const backgroundPlayback = ref(false)
const openPanel = ref<Panel | null>(null)
const quickAddInput = useTemplateRef<HTMLInputElement>('quickAddInput')
const streamArea = useTemplateRef<HTMLDivElement>('streamArea')
const { pickedId, draggingId, targetId, handleEvents, cancelSwap } = useStreamSwap(streamArea, swapStreams)
const availableSpace = ref({ width: 0, height: 0 })
const channelInput = ref('')
const filterInput = ref('')
const loadingAccount = ref(true)
const followedStatus = ref<'ready' | 'loading' | 'error'>('ready')
const loggingOut = ref(false)
const message = ref('')
const activeChannel = computed(() => streams.value.find((channel) => channel.id === activeId.value) ?? null)
const activeIndex = computed(() => orderedStreams.value.findIndex((channel) => channel.id === activeId.value))
const streamGridStyle = computed(() => {
  const { width, height } = availableSpace.value
  const columnsThatFit = Math.floor((width + tileGap) / (minTileWidth + tileGap))
  const columns = Math.max(1, Math.min(3, streams.value.length, columnsThatFit))
  const rows = Math.max(1, Math.ceil(streams.value.length / columns))
  const playerWidth = (width - (columns - 1) * tileGap) / columns - tileBorder
  const widescreenTileHeight = playerWidth * 9 / 16 + tileBorder
  const availableRowHeight = (height - (rows - 1) * tileGap) / rows
  const rowHeight = Math.max(minTileHeight, Math.min(widescreenTileHeight, availableRowHeight))

  return {
    '--stream-columns': columns,
    '--stream-gap': `${tileGap}px`,
    '--stream-row-height': `${rowHeight}px`,
  }
})
const visibleFollowed = computed(() => {
  const query = filterInput.value.trim().toLowerCase()
  return followed.value.filter((channel) => !query || channel.name.toLowerCase().includes(query) || channel.game.toLowerCase().includes(query))
})
const parentDomain = window.location.hostname
const authErrors = new Map([
  ['denied', '你已取消 Twitch 授權，可以再次登入。'],
  ['state', 'Twitch 登入已逾時或瀏覽器的登入狀態已變更，請重新登入。'],
  ['config', '請先在 .env 設定 Twitch 應用程式資料，再重新啟動。'],
  ['network', '本機 API 無法連線到 Twitch，請確認開發伺服器可連外後再登入。'],
])
let streamAreaObserver: ResizeObserver | undefined
let followedRequest: AbortController | undefined
// The player can report an ended broadcast before the followed streams API catches up.
const endedBroadcasts = new Map<string, string | undefined>()

watch(activeId, () => {
  streamArea.value?.querySelector('.stream-tile.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })

watch(profile, (account, _previous, onCleanup) => {
  if (!account) return
  void loadFollowed(true)

  function refreshFollowed() {
    if (!document.hidden) void loadFollowed()
  }

  const timer = window.setInterval(() => void loadFollowed(), followedRefreshInterval)
  document.addEventListener('visibilitychange', refreshFollowed)
  window.addEventListener('online', refreshFollowed)
  onCleanup(() => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', refreshFollowed)
    window.removeEventListener('online', refreshFollowed)
    followedRequest?.abort()
    followedRequest = undefined
    endedBroadcasts.clear()
  })
})

async function loadAccount() {
  loadingAccount.value = true
  try {
    const response = await fetch('/api/me')
    if (!response.ok) throw new Error('Unable to load Twitch account')
    const account = await response.json() as { configured: boolean; authenticated: boolean; profile: Profile | null }
    configured.value = account.configured
    profile.value = account.authenticated ? account.profile : null
  } catch {
    configured.value = null
  } finally {
    loadingAccount.value = false
  }
}

async function loadFollowed(showLoading = false) {
  const currentProfile = profile.value
  if (!currentProfile || loggingOut.value || followedRequest) return

  const request = new AbortController()
  followedRequest = request
  const isCurrent = () => profile.value === currentProfile && !request.signal.aborted && !loggingOut.value
  if (showLoading) followedStatus.value = 'loading'

  try {
    const response = await fetch('/api/followed-live', { signal: request.signal })
    if (!isCurrent()) return
    if (response.status === 401) {
      profile.value = null
      followed.value = []
      message.value = 'Twitch 登入已失效，請重新登入。'
      return
    }
    if (!response.ok) throw new Error('Unable to load followed streams')
    const channels = await response.json() as Channel[]
    if (!isCurrent()) return

    const liveById = new Map(channels.map((channel) => [channel.id, channel]))
    for (const [id, streamId] of endedBroadcasts) {
      const current = liveById.get(id)
      if (current && current.streamId === streamId) liveById.delete(id)
      else endedBroadcasts.delete(id)
    }
    followed.value = [...liveById.values()]
    followedStatus.value = 'ready'

    for (const stream of streams.value) {
      if (!stream.fromFollowed) continue
      const current = liveById.get(stream.id)
      if (current) Object.assign(stream, current)
      else removeChannel(stream.id)
    }
  } catch {
    if (isCurrent() && showLoading) followedStatus.value = 'error'
  } finally {
    if (followedRequest === request) {
      followedRequest = undefined
      if (followedStatus.value === 'loading') followedStatus.value = 'ready'
    }
  }
}

function onStreamOffline(channel: Channel) {
  const listed = followed.value.find((item) => item.login === channel.login)
  if (listed) {
    endedBroadcasts.set(listed.id, listed.streamId)
    followed.value = followed.value.filter((item) => item.id !== listed.id)
  }
  removeChannel(channel.id)
}

function addChannel(channel: Channel, fromFollowed = true) {
  const existing = streams.value.find((stream) => stream.login === channel.login)
  if (existing) {
    activeId.value = existing.id
    return
  }
  streams.value.push({ ...channel, fromFollowed, position: nextPosition++ })
  activeId.value = channel.id
}

function addManualChannel() {
  const login = channelInput.value.trim().replace(/^@/, '').toLowerCase()
  if (!/^[a-z0-9_]{1,25}$/.test(login)) {
    message.value = '請輸入有效的 Twitch 頻道名稱。'
    return
  }
  message.value = ''
  const listed = followed.value.find((channel) => channel.login === login)
  addChannel(listed ?? {
    id: `manual-${login}`,
    login,
    name: login,
    game: 'Twitch 頻道',
    title: '手動加入的頻道',
    viewers: 0,
    thumbnail: '',
  }, Boolean(listed))
  channelInput.value = ''
}

function togglePanel(panel: Panel) {
  openPanel.value = openPanel.value === panel ? null : panel
}

function selectChat(id: string) {
  activeId.value = id
  openPanel.value = 'chat'
}

async function focusQuickAdd() {
  const input = quickAddInput.value
  if (!input) return
  if (input.getClientRects().length === 0) {
    openPanel.value = 'channels'
    await nextTick()
  }
  input.focus()
}

function swapStreams(sourceId: string, destinationId: string) {
  const source = streams.value.find((stream) => stream.id === sourceId)
  const destination = streams.value.find((stream) => stream.id === destinationId)
  if (!source || !destination) return
  const position = source.position
  source.position = destination.position
  destination.position = position
}

function removeChannel(id: string) {
  cancelSwap()
  const removedIndex = orderedStreams.value.findIndex((channel) => channel.id === id)
  streams.value = streams.value.filter((channel) => channel.id !== id)
  if (activeId.value === id) {
    activeId.value = orderedStreams.value[Math.min(removedIndex, streams.value.length - 1)]?.id ?? null
  }
}

function moveActive(direction: number) {
  if (streams.value.length < 2) return
  const nextIndex = (activeIndex.value + direction + streams.value.length) % streams.value.length
  activeId.value = orderedStreams.value[nextIndex]?.id ?? null
}

function formatViewers(viewers: number) {
  return new Intl.NumberFormat('zh-TW', { notation: 'compact', maximumFractionDigits: 1 }).format(viewers)
}

function login() {
  window.location.href = '/api/auth/twitch'
}

async function logout() {
  loggingOut.value = true
  try {
    const response = await fetch('/api/logout', { method: 'POST' })
    if (!response.ok) throw new Error('Unable to log out')
    profile.value = null
    followed.value = []
  } catch {
    message.value = '目前無法登出 Twitch，請再試一次。'
  } finally {
    loggingOut.value = false
  }
}

onMounted(() => {
  if (streamArea.value) {
    streamAreaObserver = new ResizeObserver(([entry]) => {
      if (entry) availableSpace.value = { width: entry.contentRect.width, height: entry.contentRect.height }
    })
    streamAreaObserver.observe(streamArea.value)
  }

  const url = new URL(window.location.href)
  const error = url.searchParams.get('authError')
  if (error) {
    message.value = authErrors.get(error) ?? 'Twitch 登入失敗，請確認應用程式設定後再試一次。'
    url.searchParams.delete('authError')
    window.history.replaceState(window.history.state, '', url)
  }
  void loadAccount()
})

onBeforeUnmount(() => streamAreaObserver?.disconnect())
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <a class="brand" href="#" aria-label="Mixcast 首頁">
        <span class="brand-mark"><Radio :size="17" :stroke-width="2.4" /></span>
        <span class="brand-name">MIX<span>CAST</span></span>
      </a>
      <div class="topbar-actions">
        <div class="panel-toggles">
          <button class="icon-button" type="button" aria-label="追蹤中的直播" title="追蹤中的直播" aria-controls="channels-panel" :aria-expanded="openPanel === 'channels'" @click="togglePanel('channels')"><ListVideo :size="15" /><span>追蹤</span></button>
          <button class="icon-button" type="button" aria-label="聊天室" title="聊天室" aria-controls="chat-panel" :aria-expanded="openPanel === 'chat'" @click="togglePanel('chat')"><MessageCircle :size="15" /><span>聊天室</span></button>
        </div>
        <template v-if="profile">
          <a class="account-profile" :href="`https://www.twitch.tv/${encodeURIComponent(profile.login)}`" :aria-label="`${profile.name} 的 Twitch 頻道`" target="_blank" rel="noopener noreferrer">
            <img v-if="profile.image" :src="profile.image" alt="" />
            <span class="account-name"><strong>{{ profile.name }}</strong><small>@{{ profile.login }}</small></span>
          </a>
          <button class="icon-button" type="button" title="登出 Twitch" aria-label="登出 Twitch" :disabled="loggingOut" @click="logout"><LogOut :size="15" /></button>
        </template>
        <button v-else class="connect-button" type="button" :disabled="!configured" @click="login">
          <LogIn :size="15" /> 使用 Twitch 登入
        </button>
      </div>
    </header>

    <div class="workspace" :data-open-panel="openPanel">
      <aside id="channels-panel" class="sidebar" aria-labelledby="channels-heading">
        <div class="panel-heading">
          <h2 id="channels-heading">追蹤中的直播</h2>
          <span class="count">{{ followed.length }}</span>
        </div>
        <label class="search-box">
          <Search :size="14" />
          <input v-model="filterInput" type="search" placeholder="搜尋直播主或分類" aria-label="搜尋直播主或分類" />
        </label>

        <div class="sidebar-content">
          <p v-if="loadingAccount" class="sidebar-state">正在確認 Twitch 登入狀態…</p>
          <div v-else-if="!profile" class="sidebar-state">
            <p v-if="configured">登入 Twitch 以查看追蹤中的直播。</p>
            <p v-else-if="configured === false">請在 <code>.env</code> 填入 Twitch 應用程式資料，再重新啟動。</p>
            <template v-else>
              <p>暫時無法載入 Twitch 登入資訊。</p>
              <button class="text-action" type="button" @click="loadAccount">重試</button>
            </template>
          </div>
          <p v-else-if="followedStatus === 'loading'" class="sidebar-state">正在載入追蹤中的直播…</p>
          <div v-else-if="followedStatus === 'error'" class="sidebar-state">
            <p>目前無法載入追蹤中的直播。</p>
            <button class="text-action" type="button" @click="loadFollowed(true)">重試</button>
          </div>
          <div v-else-if="visibleFollowed.length" class="channel-list">
            <button v-for="channel in visibleFollowed" :key="channel.id" class="channel-row" :class="{ 'is-added': streams.some((stream) => stream.login === channel.login) }" type="button" @click="addChannel(channel)">
              <span class="avatar-wrap"><img v-if="channel.thumbnail" :src="channel.thumbnail" alt="" /><span v-else class="avatar-fallback">{{ channel.name.slice(0, 1).toUpperCase() }}</span><i class="avatar-live"></i></span>
              <span class="channel-copy"><strong>{{ channel.name }}</strong><small>{{ channel.game || '正在直播' }}</small></span>
              <span class="viewer-count">{{ formatViewers(channel.viewers) }}</span>
            </button>
          </div>
          <p v-else class="sidebar-state">{{ followed.length ? '沒有符合的直播主。' : '目前沒有追蹤中的直播。' }}</p>
        </div>

        <form class="quick-add" @submit.prevent="addManualChannel">
          <span class="at-symbol" aria-hidden="true">@</span>
          <input ref="quickAddInput" v-model="channelInput" maxlength="26" placeholder="Twitch 頻道名稱" aria-label="Twitch 頻道名稱" />
          <button type="submit" aria-label="加入頻道" title="加入頻道"><Plus :size="16" /></button>
        </form>
      </aside>

      <main class="stage">
        <div class="stage-heading">
          <h1>觀看中 <span class="count">{{ streams.length }}</span></h1>
          <div class="stage-tools">
            <button v-if="streams.length" class="background-playback" type="button" :aria-pressed="backgroundPlayback" @click="backgroundPlayback = !backgroundPlayback">
              <Volume2 :size="14" /> 背景播放（有聲）
            </button>
            <button class="icon-button" type="button" title="新增直播" aria-label="新增直播" @click="focusQuickAdd"><Plus :size="16" /></button>
          </div>
        </div>

        <div ref="streamArea" class="stage-content" :class="{ 'stream-grid': streams.length, 'is-dragging': draggingId, 'is-picking': pickedId }" :style="streamGridStyle">
          <article
            v-for="channel in streams" :key="channel.id" class="stream-tile"
            :data-stream-id="channel.id" :style="{ order: channel.position }"
            :class="{
              'is-active': activeId === channel.id,
              'is-source': (draggingId ?? pickedId) === channel.id,
              'is-target': targetId === channel.id,
            }"
          >
            <TwitchStreamPlayer
              :channel="channel.login"
              :title="`${channel.name} 的 Twitch 直播`"
              :background-playback="backgroundPlayback"
              @offline="onStreamOffline(channel)"
              @controls-unavailable="message = '無法載入背景播放控制，可使用 Twitch 播放器的音量按鈕。'"
            />
            <div class="stream-actions">
              <button
                v-if="streams.length > 1" class="swap-stream" type="button"
                :aria-label="`交換 ${channel.name} 的位置`" :aria-pressed="pickedId === channel.id"
                :title="pickedId === channel.id ? '取消交換' : pickedId ? '與這個直播交換位置' : '拖曳到另一個直播，或依序點選兩個把手交換位置'"
                v-on="handleEvents"
              >
                <GripVertical :size="17" />
              </button>
              <button class="stream-chat" type="button" :aria-label="`顯示 ${channel.name} 的聊天室`" :title="`顯示 ${channel.name} 的聊天室`" :aria-pressed="activeId === channel.id" @click="selectChat(channel.id)">
                <MessageCircle :size="15" />
              </button>
              <button class="remove-stream" type="button" :aria-label="`移除 ${channel.name}`" title="移除此直播" @click="removeChannel(channel.id)"><X :size="14" /></button>
            </div>
          </article>
          <div v-if="!streams.length" class="empty-stage">
            <span class="empty-screen"><Tv :size="28" :stroke-width="1.5" /></span>
            <h2>尚未加入直播</h2>
            <p>選擇追蹤中的直播，或輸入 Twitch 頻道名稱。</p>
            <button class="text-action" type="button" @click="focusQuickAdd"><Plus :size="14" /> 新增直播</button>
          </div>
        </div>
      </main>

      <aside id="chat-panel" class="chat-panel" aria-labelledby="chat-heading">
        <div class="panel-heading">
          <h2 id="chat-heading"><MessageCircle :size="15" /> 聊天室</h2>
          <div v-if="streams.length > 1" class="chat-switcher">
            <button class="icon-button" type="button" title="上一個聊天室" aria-label="上一個聊天室" @click="moveActive(-1)"><ChevronLeft :size="14" /></button>
            <span>{{ activeIndex + 1 }} / {{ streams.length }}</span>
            <button class="icon-button" type="button" title="下一個聊天室" aria-label="下一個聊天室" @click="moveActive(1)"><ChevronRight :size="14" /></button>
          </div>
        </div>
        <template v-if="activeChannel">
          <div class="chat-channel">{{ activeChannel.name }}</div>
          <div class="chat-frame-wrap"><iframe :src="`https://www.twitch.tv/embed/${encodeURIComponent(activeChannel.login)}/chat?parent=${encodeURIComponent(parentDomain)}&darkpopout`" :title="`${activeChannel.name} 的聊天室`"></iframe></div>
        </template>
        <div v-else class="chat-empty"><MessageCircle :size="24" /><p>加入直播後顯示聊天室。</p></div>
      </aside>
    </div>

    <div v-if="message" class="toast-message" role="status"><span>{{ message }}</span><button class="icon-button" type="button" aria-label="關閉訊息" @click="message = ''"><X :size="14" /></button></div>
  </div>
</template>
