<script setup lang="ts">
// Вложения сообщения: картинки — миниатюрами (клик открывает крупно), остальное — карточкой «Скачать».
// cloud — показать «☁ В облако» (только главной учётке, если подключены облачные диски).
type Attachment = { id: string; name: string; mime: string; size: number; kind: 'image' | 'pdf' | 'text' | 'other'; expired?: boolean }

defineProps<{ files: Attachment[]; cloud?: boolean }>()
const emit = defineEmits<{ 'cloud-save': [file: Attachment] }>()

function url(file: Attachment, download = false) {
  return '/api/attachments/' + encodeURIComponent(file.id) + (download ? '?download=1' : '')
}

function size(value: number) {
  const units = ['Б', 'КБ', 'МБ', 'ГБ']
  let current = value
  let unit = 0
  while (current >= 1024 && unit < units.length - 1) { current /= 1024; unit++ }
  return (current >= 100 || unit === 0 ? Math.round(current) : current.toFixed(1)).toString().replace('.', ',') + ' ' + units[unit]
}

function icon(file: Attachment) {
  if (file.kind === 'pdf') return 'PDF'
  if (file.kind === 'text') return 'TXT'
  const ext = file.name.split('.').pop()?.toUpperCase() ?? ''
  return ext && ext.length <= 4 && ext !== file.name.toUpperCase() ? ext : 'FILE'
}
</script>

<template>
  <div class="attachment-list">
    <template v-for="file in files" :key="file.id">
      <span v-if="file.expired" class="attachment-card attachment-expired" :title="file.name + ': файл удалён с сервера через 30 дней хранения'">
        <span class="attachment-icon" aria-hidden="true">{{ icon(file) }}</span>
        <span class="attachment-meta">
          <span class="attachment-name">{{ file.name }}</span>
          <span class="attachment-size">удалён по сроку хранения</span>
        </span>
      </span>
      <figure v-else-if="file.kind === 'image'" class="attachment-image">
        <a :href="url(file)" target="_blank" rel="noopener" :title="'Открыть ' + file.name">
          <img :src="url(file)" :alt="file.name" loading="lazy">
        </a>
        <figcaption>
          <span class="attachment-name">{{ file.name }}</span>
          <span class="attachment-links">
            <button v-if="cloud" type="button" class="attachment-cloud" :title="'Сохранить ' + file.name + ' в облако'" @click="emit('cloud-save', file)">☁ В облако</button>
            <a :href="url(file, true)" :download="file.name">Скачать</a>
          </span>
        </figcaption>
      </figure>
      <span v-else class="attachment-group">
        <a class="attachment-card" :href="url(file, true)" :download="file.name" :title="'Скачать ' + file.name">
          <span class="attachment-icon" aria-hidden="true">{{ icon(file) }}</span>
          <span class="attachment-meta">
            <span class="attachment-name">{{ file.name }}</span>
            <span class="attachment-size">{{ size(file.size) }}</span>
          </span>
          <span class="attachment-action">Скачать ↓</span>
        </a>
        <button v-if="cloud" type="button" class="attachment-cloud" :title="'Сохранить ' + file.name + ' в облако'" @click="emit('cloud-save', file)">☁</button>
      </span>
    </template>
  </div>
</template>
