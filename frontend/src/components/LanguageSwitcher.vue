<template>
  <!-- Modified for this independent distribution. See NOTICE and CHANGELOG.md. -->
  <div ref="buttonRef" class="relative" @keydown.esc="showLanguageMenu = false">
    <button type="button" class="inline-flex items-center gap-1 p-2 rounded-lg hover:bg-gray-500/10"
            :class="darkMode ? 'text-gray-300' : 'text-gray-600'"
            :aria-label="$t('language.toggle')" :aria-expanded="showLanguageMenu" @click="toggleLanguageMenu">
      <IconTranslate /><span class="text-xs font-medium">{{ currentLanguage === 'zh-CN' ? '中文' : 'EN' }}</span>
    </button>
    <div v-if="showLanguageMenu" class="absolute right-0 mt-2 p-1 w-36 rounded-xl shadow-lg z-10 border"
         :class="darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'">
      <button v-for="(key, lang) in { 'zh-CN': 'language.zh', 'en-US': 'language.en' }" :key="lang"
              type="button" @click="changeLanguage(lang)" :aria-pressed="currentLanguage === lang"
              class="block w-full text-left rounded-lg px-3 py-2 text-sm hover:bg-gray-500/10"
              :class="currentLanguage === lang ? 'bg-blue-500/10 font-semibold' : ''">{{ $t(key) }}</button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from "vue";
import { useLocalStorage, onClickOutside } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { saveLanguagePreference } from "../i18n";
import { IconTranslate } from "@/components/icons";

const props = defineProps({
  darkMode: {
    type: Boolean,
    default: false,
  },
});

const { locale } = useI18n();
const buttonRef = ref(null);
const showLanguageMenu = ref(false);
const currentLanguage = computed(() => locale.value);
const storedLanguage = useLocalStorage("language", locale.value);

// 初始化时检查当前语言
onMounted(() => {
  // 确保语言与本地存储一致
  if (storedLanguage.value && storedLanguage.value !== locale.value) {
    locale.value = storedLanguage.value;
  }
});

// 切换语言菜单显示状态
const toggleLanguageMenu = () => {
  showLanguageMenu.value = !showLanguageMenu.value;
};

// 切换语言
const changeLanguage = (lang) => {
  locale.value = lang;
  document.documentElement.lang = lang;
  saveLanguagePreference(lang);
  showLanguageMenu.value = false;

  // 触发全局事件，用于通知其他组件语言已更改
  window.dispatchEvent(new CustomEvent("languageChanged", { detail: { locale: lang } }));
};

// 点击外部关闭菜单（VueUse 自动管理监听器与清理）
onClickOutside(buttonRef, () => {
  if (!showLanguageMenu.value) return;
  showLanguageMenu.value = false;
});
</script>
