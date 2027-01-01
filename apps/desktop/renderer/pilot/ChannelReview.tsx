import { useLayoutEffect, useRef } from 'react'
import { mountChannelPaths } from './channelPanel'
import './channel.css'

export default function ChannelReview({ readOnly }: { readOnly: boolean }) {
  const host = useRef<HTMLElement>(null)
  useLayoutEffect(() => mountChannelPaths(host.current!, readOnly), [readOnly])
  return <section ref={host} aria-label="第二路提醒" />
}
