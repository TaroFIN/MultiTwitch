<script lang="ts">
type PlayerListener = () => void

type TwitchPlayer = {
  addEventListener(event: string, listener: PlayerListener): void
  removeEventListener?(event: string, listener: PlayerListener): void
  destroy?(): void
  play(): void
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
let player: TwitchPlayer | undefined
let listeners: [event: string, listener: PlayerListener][] = []
let ready = false
let playing = false
let resumeOnReturn = false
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

function onReady() {
  ready = true
  syncAudio()
}

function isInBackground() {
  return document.hidden || !props.pageVisible
}

function onVisibilityChange() {
  if (isInBackground()) return
  const shouldResume = resumeOnReturn && !playing
  resumeOnReturn = false
  if (shouldResume) player?.play()
}

watch(() => props.pageVisible, onVisibilityChange, { flush: 'post' })

function onPause() {
  const wasPlaying = playing
  playing = false
  // Retry once per background interval, without restarting a manually paused stream.
  if (wasPlaying && isInBackground() && !resumeOnReturn) {
    resumeOnReturn = true
    player?.play()
  }
}

function onPlaybackBlocked() {
  playing = false
  if (isInBackground()) resumeOnReturn = true
}

function onStreamEnd() {
  playing = false
  resumeOnReturn = false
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
      [Player.PLAY, () => { playing = true }],
      [Player.PAUSE, onPause],
      [Player.PLAYBACK_BLOCKED, onPlaybackBlocked],
      [Player.OFFLINE, onStreamEnd],
      [Player.ENDED, onStreamEnd],
    ]
    for (const [event, listener] of listeners) player.addEventListener(event, listener)
    document.addEventListener('visibilitychange', onVisibilityChange)
  } catch {
    if (!container.value) return
    useFallback.value = true
    emit('controlsUnavailable')
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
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
