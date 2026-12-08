import { useMutation } from '@tanstack/react-query'
import { router } from 'expo-router'
import { useState } from 'react'

import { Button, Display, ErrorState, Header, Input, Notice, Screen, useToast } from '@/components/ui'
import { api, errorMessage, upload } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { pickFromLibrary } from '@/lib/pick'
import type { Me } from '@/lib/types'
import { space } from '@/theme'

export default function SettingsScreen() {
  const { me, setMe, refreshMe } = useAuth()
  const toast = useToast()
  const [name, setName] = useState(me?.full_name ?? '')
  const [phone, setPhone] = useState(me?.phone ?? '')
  const save = useMutation({
    mutationFn: () => api<Me>('/students/me', { method: 'PATCH', body: { full_name: name.trim(), phone: phone.trim() || null } }),
    onSuccess: (next) => {
      setMe(next)
      toast('Profile updated')
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  async function changePhoto() {
    try {
      const file = (await pickFromLibrary())[0]
      if (!file) return
      await upload('/students/me/avatar', file)
      await refreshMe()
      toast('Profile photo updated')
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }
  if (!me) return <ErrorState error="Profile not available" />
  return (
    <Screen keyboard header={<Header title="Settings" />}>
      <Display size={34}>Profile settings</Display>
      <Notice tone="info" title={`University email: ${me.email}`}>
        Your verified university and registration number can’t be changed here. Contact your university administrator if these details are wrong.
      </Notice>
      <Button title="Change profile photo" icon="image" variant="secondary" onPress={changePhoto} style={{ marginTop: space.lg, marginBottom: space.lg }} />
      <Input label="Full name" required value={name} onChangeText={setName} maxLength={120} />
      <Input label="Phone number (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+91 98765 43210" />
      <Button title="Save changes" icon="check" onPress={() => save.mutate()} loading={save.isPending} disabled={name.trim().length < 2} />
      <Button title="Verification status" variant="ghost" icon="shield" onPress={() => router.push('/verification')} style={{ marginTop: space.md }} />
    </Screen>
  )
}
