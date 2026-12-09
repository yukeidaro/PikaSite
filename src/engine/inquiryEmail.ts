import { utilitySubject } from './powerLabels'
import type { Lang } from '../types'
import { stakeholderPacketText, type StakeholderPacket } from './stakeholderPacket'

export function inquiryEmail(packet: StakeholderPacket, lang: Lang) {
  const brief = stakeholderPacketText(packet, false)
  return lang === 'ja'
    ? { subject: packet.inquiryId === 'utility' ? utilitySubject[lang] : `データセンター候補地の事前相談：${packet.topic}`, body: `${packet.office} 御中\n\n候補地の概念計画について事前相談をお願いいたします。\n\n${brief}\n\n必要資料と手順をご教示ください。` }
    : { subject: packet.inquiryId === 'utility' ? utilitySubject[lang] : `Preliminary data center site inquiry: ${packet.topic}`, body: `To ${packet.office}\n\nPlease advise on this preliminary site concept.\n\n${brief}\n\nPlease advise on required materials and next steps.` }
}

export function mailto(address: string, subject: string, body: string) {
  const recipient = address.split('@').map(encodeURIComponent).join('@')
  return `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))}`
}

export function consultationMail(address: string, subject: string, body: string) {
  const full = mailto(address, subject, body)
  const copyBody = full.length > 1800
  return { copyBody, href: copyBody ? full.slice(0, full.indexOf('&body=')) : full }
}
