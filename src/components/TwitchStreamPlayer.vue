<script lang="ts">
type PlayerListener = () => void

type TwitchPlayer = {
  addEventListener(event: string, listener: PlayerListener): void
  removeEventListener?(event: string, listener: PlayerListener): void
  destroy?(): void
  play(): void
  isPaused(): boolean
  getEnded(): boolean
  getMuted(): boolean
  setMuted(muted: boolean): void
  getVolume(): number
  setVolume(volume: number): void
}

type TwitchPlayerConstructor = {
  new (id: string, options: {
    channel: string
    width: string
    height: string
    parent: string[]
    autoplay: boolean
    muted: boolean
  }): TwitchPlayer
  READY: string
  PLAY: string
  PAUSE: string
  PLAYBACK_BLOCKED: string
  OFFLINE: string
  ENDED: string
}

type TwitchWindow = Window & { Twitch?: { Player?: TwitchPlayerConstructor } }

let playerSdk: Promise<TwitchPlayerConstructor> | undefined

function loadPlayerSdk() {
  const existing = (window as TwitchWindow).Twitch?.Player
  if (existing) return Promise.resolve(existing)

  playerSdk ??= new Promise<TwitchPlayerConstructor>((resolve, reject) => {
    const script = document.createElement('script')
    const timeout = window.setTimeout(onError, 8000)

    function onError() {
      window.clearTimeout(timeout)
      script.remove()
      reject(new Error('Unable to load the Twitch player'))
    }

    script.src = 'https://player.twitch.tv/js/embed/v1.js'
    script.async = true
    script.onerror = onError
    script.onload = () => {
      const Player = (window as TwitchWindow).Twitch?.Player
      if (!Player) return onError()
      window.clearTimeout(timeout)
      resolve(Player)
    }
    document.head.append(script)
  }).catch((error: unknown) => {
    playerSdk = undefined
    throw error
  })

  return playerSdk
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'

const props = defineProps<{ channel: string; title: string; pageVisible: boolean; backgroundPlayback: boolean }>()
const emit = defineEmits<{ controlsUnavailable: []; offline: [] }>()
const playerId = useId()
const container = useTemplateRef<HTMLDivElement>('container')
const useFallback = ref(false)
const parent = window.location.hostname
const fallbackUrl = computed(() => {
  const params = new URLSearchParams({ channel: props.channel, parent, autoplay: 'true', muted: 'true' })
  return `https://player.twitch.tv/?${params}`
})

const quietVolume = 0.08
const resumeCheckInterval = 3000
let player: TwitchPlayer | undefined
let listeners: [event: string, listener: PlayerListener][] = []
let ready = false
let playbackBlocked = false
let resumeTimer: number | undefined
let nextResumeAt = 0
let previousAudio: { muted: boolean; volume: number } | undefined

function syncAudio() {
  if (!ready || !player) return

  if (props.backgroundPlayback) {
    const muted = player.getMuted()
    const volume = player.getVolume()
    if (!muted && volume > 0) return
    previousAudio = { muted, volume }
    player.setVolume(quietVolume)
    player.setMuted(false)
  } else if (previousAudio) {
    player.setMuted(previousAudio.muted)
    player.setVolume(previousAudio.volume)
    previousAudio = undefined
  }
}

watch(() => props.backgroundPlayback, syncAudio)

function resumeIfPaused(pauseReported = false) {
  if (!ready || !player || playbackBlocked || Date.now() < nextResumeAt) return
  // Twitch can send PAUSE before the separate state update used by isPaused().
  if (!pauseReported && !player.isPaused()) return
  if (player.getEnded()) return

  // A rejected play request can itself cause another PAUSE event.
  nextResumeAt = Date.now() + 1000
  player.play()
}

function onReady() {
  if (ready) return
  ready = true
  syncAudio()
  // Catch players that start paused or miss a PAUSE event while hidden.
  resumeTimer = window.setInterval(resumeIfPaused, resumeCheckInterval)
  resumeIfPaused()
}

function retryPlayback() {
  playbackBlocked = false
  nextResumeAt = 0
  resumeIfPaused()
}

function onVisibilityChange() {
  if (!document.hidden && props.pageVisible) retryPlayback()
}

function onUserInteraction() {
  if (playbackBlocked) retryPlayback()
}

watch(() => props.pageVisible, onVisibilityChange, { flush: 'post' })

function onStreamEnd() {
  ready = false
  window.clearInterval(resumeTimer)
  emit('offline')
}

onMounted(async () => {
  try {
    const Player = await loadPlayerSdk()
    if (!container.value) return

    player = new Player(playerId, {
      channel: props.channel,
      width: '100%',
      height: '100%',
      parent: [parent],
      autoplay: true,
      muted: true,
    })
    const iframe = container.value.querySelector('iframe')
    if (iframe) iframe.title = props.title

    listeners = [
      [Player.READY, onReady],
      [Player.PLAY, () => { playbackBlocked = false }],
      [Player.PAUSE, () => resumeIfPaused(true)],
      [Player.PLAYBACK_BLOCKED, () => { playbackBlocked = true }],
      [Player.OFFLINE, onStreamEnd],
      [Player.ENDED, onStreamEnd],
    ]
    for (const [event, listener] of listeners) player.addEventListener(event, listener)
    document.addEventListener('visibilitychange', onVisibilityChange)
    document.addEventListener('click', onUserInteraction)
  } catch {
    if (!container.value) return
    useFallback.value = true
    emit('controlsUnavailable')
  }
})

onBeforeUnmount(() => {
  ready = false
  window.clearInterval(resumeTimer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  document.removeEventListener('click', onUserInteraction)
  for (const [event, listener] of listeners) player?.removeEventListener?.(event, listener)
  player?.destroy?.()
})
</script>

<template>
  <div class="player-frame">
    <iframe v-if="useFallback" :src="fallbackUrl" :title="title" allow="autoplay; fullscreen" allowfullscreen></iframe>
    <div v-else :id="playerId" ref="container" class="twitch-player"></div>
  </div>
</template>
