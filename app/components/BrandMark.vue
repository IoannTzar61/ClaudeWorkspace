<script setup lang="ts">
// Знак панели. Линейная стилистика:
// плавные «рукописные» линии со скруглёнными концами и отдельная точка,
// один цвет (currentColor), без подложки.
defineProps<{ size?: number }>()
</script>

<template>
  <svg
    class="brand-svg"
    :width="size || 34"
    :height="size || 34"
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
  >
    <!-- «C» — открытая петля, как облачко реплики -->
    <path
      d="M35.2 13.2C31.3 8.9 25.3 7.3 19.6 9.2 11.8 11.8 7.7 20.3 10.3 28.1c2.5 7.4 10.4 11.5 17.9 9.4 3.1-.9 5.7-2.7 7.6-5.2"
      stroke="currentColor"
      stroke-width="5.6"
      stroke-linecap="round"
    />
    <!-- Волна внутри — «W» одним росчерком -->
    <path
      d="M17.4 20.6c.9 4.2 1.9 6.1 3 6.1 1.4 0 1.8-4.6 3.1-4.6s1.7 4.6 3.1 4.6c1.1 0 2-1.9 2.9-6.1"
      stroke="currentColor"
      stroke-width="3.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <!-- Точка-акцент -->
    <circle cx="38.6" cy="22.6" r="3.4" fill="currentColor" />
  </svg>
</template>
