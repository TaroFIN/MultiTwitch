<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  GripVertical,
  LayoutGrid,
  ListVideo,
  LogIn,
  LogOut,
  MessageCircle,
  Pin,
  PinOff,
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

const streamsPerPage = 9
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
const watchingByLogin = computed(() => new Map(streams.value.map((stream) => [stream.login, stream])))
const gridActiveId = ref<string | null>(null)
const mainId = ref<string | null>(null)
const showingMain = ref(false)
const mainChatId = ref<string | null>(null)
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

// Browsing chat on the main page must not change the grid's return page.
const mainChannel = computed(() => streams.value.find((channel) => channel.id === mainId.value))
const activeId = computed(() => showingMain.value ? mainId.value : gridActiveId.value)
const chatId = computed(() => mainChatId.value ?? activeId.value)
const activeChannel = computed(() => streams.value.find((channel) => channel.id === chatId.value) ?? null)
const activeIndex = computed(() => orderedStreams.value.findIndex((channel) => channel.id === chatId.value))
const gridIndex = computed(() => orderedStreams.value.findIndex((channel) => channel.id === gridActiveId.value))
const pageCount = computed(() => Math.ceil(streams.value.length / streamsPerPage))
const pageIndex = computed(() => Math.floor(Math.max(0, gridIndex.value) / streamsPerPage))
const pageStreamIds = computed(() => {
  if (showingMain.value && mainId.value) return new Set([mainId.value])
  const start = pageIndex.value * streamsPerPage
  return new Set(orderedStreams.value.slice(start, start + streamsPerPage).map((stream) => stream.id))
})
const streamGridStyle = computed(() => {
  if (showingMain.value) return
  const { width, height } = availableSpace.value
  const columnsThatFit = Math.floor((width + tileGap) / (minTileWidth + tileGap))
  const columns = Math.max(1, Math.min(3, pageStreamIds.value.size, columnsThatFit))
  const rows = Math.max(1, Math.ceil(pageStreamIds.value.size / columns))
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

watch([pageIndex, showingMain], cancelSwap)
watch([gridActiveId, pageIndex, showingMain], () => {
  if (showingMain.value) return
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

    const offlineIds: string[] = []
    for (const stream of streams.value) {
      if (!stream.fromFollowed) continue
      const current = liveById.get(stream.id)
      if (current) Object.assign(stream, current)
      else offlineIds.push(stream.id)
    }
    if (offlineIds.length) removeChannels(...offlineIds)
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
  removeChannels(channel.id)
}

function toggleFollowedChannel(channel: Channel) {
  const existing = watchingByLogin.value.get(channel.login)
  if (existing) removeChannels(existing.id)
  else addChannel(channel)
}

function addChannel(channel: Channel, fromFollowed = true) {
  streams.value.push({ ...channel, fromFollowed, position: nextPosition++ })
  showGrid(channel.id)
}

function addManualChannel() {
  const login = channelInput.value.trim().replace(/^@/, '').toLowerCase()
  if (!/^[a-z0-9_]{1,25}$/.test(login)) {
    message.value = '請輸入有效的 Twitch 頻道名稱。'
    return
  }
  message.value = ''
  channelInput.value = ''
  const existing = watchingByLogin.value.get(login)
  if (existing) {
    showGrid(existing.id)
    return
  }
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
}

function togglePanel(panel: Panel) {
  openPanel.value = openPanel.value === panel ? null : panel
}

function showGrid(id = gridActiveId.value) {
  gridActiveId.value = id
  showingMain.value = false
  mainChatId.value = null
}

function showMain() {
  if (!mainId.value) return
  mainChatId.value = null
  showingMain.value = true
}

function toggleMain(id: string) {
  if (mainId.value === id) {
    mainId.value = null
    showGrid()
    return
  }

  gridActiveId.value = id
  mainId.value = id
  showMain()
}

function setActiveChat(id: string) {
  if (showingMain.value) mainChatId.value = id
  else gridActiveId.value = id
}

function selectChat(id: string) {
  setActiveChat(id)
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

function removeChannels(...ids: string[]) {
  cancelSwap()
  const previousIndex = gridIndex.value
  const previousPage = pageIndex.value
  const removed = new Set(ids)
  streams.value = streams.value.filter((channel) => !removed.has(channel.id))
  if (mainChatId.value && removed.has(mainChatId.value)) mainChatId.value = null
  if (mainId.value && removed.has(mainId.value)) {
    mainId.value = null
    showGrid()
  }

  // Resolve the page once per refresh, keeping the active chat if it's still on that page.
  const targetPage = Math.min(previousPage, pageCount.value - 1)
  if (gridIndex.value === -1 || pageIndex.value !== targetPage) {
    gridActiveId.value = orderedStreams.value[Math.min(previousIndex, streams.value.length - 1)]?.id ?? null
  }
}

function goToPage(index: number) {
  const first = orderedStreams.value[index * streamsPerPage]
  if (first) showGrid(first.id)
}

function moveActive(direction: number) {
  if (streams.value.length < 2) return
  const nextIndex = (activeIndex.value + direction + streams.value.length) % streams.value.length
  const next = orderedStreams.value[nextIndex]
  if (next) setActiveChat(next.id)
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
            <button
              v-for="channel in visibleFollowed" :key="channel.id" class="channel-row" type="button"
              :aria-pressed="watchingByLogin.has(channel.login)"
              :title="watchingByLogin.has(channel.login) ? `取消觀看 ${channel.name}` : `觀看 ${channel.name}`"
              @click="toggleFollowedChannel(channel)"
            >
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
          <nav v-if="mainChannel || pageCount > 1" class="stream-pager" aria-label="觀看區分頁">
            <div v-if="mainChannel" class="view-switch">
              <button type="button" :aria-pressed="!showingMain" @click="showGrid()">
                <LayoutGrid :size="14" /> 九格
              </button>
              <button type="button" :aria-pressed="showingMain" :aria-label="`主看 ${mainChannel.name}`" :title="`主看 ${mainChannel.name}`" @click="showMain">
                <Pin :size="14" /> 主看 <span class="main-name">{{ mainChannel.name }}</span>
              </button>
            </div>
            <template v-if="!showingMain && pageCount > 1">
              <button class="icon-button" type="button" title="上一頁" aria-label="上一頁" :disabled="pageIndex === 0" @click="goToPage(pageIndex - 1)"><ChevronLeft :size="16" /></button>
              <span aria-live="polite" aria-atomic="true">第 {{ pageIndex + 1 }} / {{ pageCount }} 頁</span>
              <button class="icon-button" type="button" title="下一頁" aria-label="下一頁" :disabled="pageIndex === pageCount - 1" @click="goToPage(pageIndex + 1)"><ChevronRight :size="16" /></button>
            </template>
          </nav>
          <div class="stage-tools">
            <button v-if="streams.length" class="background-playback" type="button" aria-label="背景播放（有聲）" title="背景播放（有聲）" :aria-pressed="backgroundPlayback" @click="backgroundPlayback = !backgroundPlayback">
              <Volume2 :size="14" /> <span>背景播放（有聲）</span>
            </button>
            <button class="icon-button" type="button" title="新增直播" aria-label="新增直播" @click="focusQuickAdd"><Plus :size="16" /></button>
          </div>
        </div>

        <div ref="streamArea" class="stage-content" :class="{ 'stream-grid': streams.length, 'is-main': showingMain, 'is-dragging': draggingId, 'is-picking': pickedId }" :style="streamGridStyle">
          <article
            v-for="channel in streams" :key="channel.id" class="stream-tile"
            :inert="!pageStreamIds.has(channel.id)"
            :data-stream-id="channel.id" :style="{ order: channel.position }"
            :class="{
              'is-active': activeId === channel.id,
              'is-source': (draggingId ?? pickedId) === channel.id,
              'is-target': targetId === channel.id,
            }"
          >
            <TwitchStreamPlayer
              :channel="channel.login"
              :page-visible="pageStreamIds.has(channel.id)"
              :title="`${channel.name} 的 Twitch 直播`"
              :background-playback="backgroundPlayback"
              @offline="onStreamOffline(channel)"
              @controls-unavailable="message = '無法載入 Twitch 播放控制，自動續播與背景音量調整暫時無法使用。'"
            />
            <div class="stream-actions">
              <button
                v-if="pageStreamIds.size > 1" class="swap-stream" type="button"
                :aria-label="`交換 ${channel.name} 的位置`" :aria-pressed="pickedId === channel.id"
                :title="pickedId === channel.id ? '取消交換' : pickedId ? '與這個直播交換位置' : '拖曳到另一個直播，或依序點選兩個把手交換位置'"
                v-on="handleEvents"
              >
                <GripVertical :size="17" />
              </button>
              <button
                class="main-stream" type="button" :aria-pressed="mainId === channel.id"
                :aria-label="`${mainId === channel.id ? '取消主看' : '主看'} ${channel.name}`"
                :title="mainId === channel.id ? '取消主看並回到九格' : `將 ${channel.name} 設為主看`"
                @click="toggleMain(channel.id)"
              >
                <PinOff v-if="mainId === channel.id" :size="14" />
                <Pin v-else :size="14" />
                {{ mainId === channel.id ? '取消主看' : '主看' }}
              </button>
              <button class="stream-chat" type="button" :aria-label="`顯示 ${channel.name} 的聊天室`" :title="`顯示 ${channel.name} 的聊天室`" :aria-pressed="chatId === channel.id" @click="selectChat(channel.id)">
                <MessageCircle :size="15" />
              </button>
              <button class="remove-stream" type="button" :aria-label="`移除 ${channel.name}`" title="移除此直播" @click="removeChannels(channel.id)"><X :size="14" /></button>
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
