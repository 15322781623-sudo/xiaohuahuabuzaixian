<template>
  <div class="token-import-page">
    <div class="container">
      <!-- 页面头部 -->
      <div class="page-header">
        <div class="header-content">
          <div class="header-top">
            <img alt="XYZW" class="brand-logo" src="/icons/gangzhongwang.png">
            <!-- 云端同步入口 -->
            <div style="position: absolute; right: 96px; top: 50%; transform: translateY(-50%);">
              <n-button quaternary circle size="small" title="云端配置同步" @click="showCloudSync = true">
                <template #icon>
                  <n-icon><CloudOutline /></n-icon>
                </template>
              </n-button>
            </div>
            <!-- 自动跳转设置入口 -->
            <div style="position: absolute; right: 48px; top: 50%; transform: translateY(-50%);">
              <n-popover trigger="click" placement="bottom-end" :show-arrow="false">
                <template #trigger>
                  <n-button quaternary circle size="small" title="自动跳转设置">
                    <template #icon>
                      <n-icon><TimerOutline /></n-icon>
                    </template>
                  </n-button>
                </template>
                <div style="width: 240px; padding: 4px 0;">
                  <div v-for="p in redirectPageStates" :key="p.key" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <span>{{ p.label }}自动跳转</span>
                    <n-switch :value="p.enabled" size="small" @update:value="(on) => toggleRedirectPage(p.key, on)" />
                  </div>
                  <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <span>默认启动页</span>
                    <n-select
                      :value="defaultStartPage"
                      :options="DEFAULT_START_PAGES.map(p => ({ label: p.label, value: p.key }))"
                      size="small"
                      style="width: 110px;"
                      @update:value="saveDefaultStartPage"
                    />
                  </div>
                  <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span>倒计时（秒）</span>
                    <n-input-number
                      v-model:value="autoRedirectSeconds"
                      :min="10"
                      :max="3600"
                      :step="10"
                      size="small"
                      style="width: 110px;"
                      @update:value="saveRedirectSeconds"
                    />
                  </div>
                  <div style="margin-top: 8px; color: var(--text-tertiary, #999); font-size: 12px;">
                    各页面独立控制，默认仅首页开启
                  </div>
                </div>
              </n-popover>
            </div>
            <!-- 主题切换按钮 -->
            <ThemeToggle></ThemeToggle>
          </div>
          <h1>游戏Token管理</h1>
        </div>
      </div>

      <!-- 自动跳转提示（设置开启后显示，可取消） -->
      <div v-if="countdown > 0" style="display: flex; align-items: center; margin-top: 8px;">
        <n-tag type="warning" :bordered="false" size="medium">
          ⏱ {{ countdown }}秒后自动跳转到批量日常页面
        </n-tag>
        <n-button size="small" quaternary type="warning" style="margin-left: 8px;" @click="cancelAutoRedirect">
          取消跳转
        </n-button>
      </div>

      <!-- Token导入区域（n-modal 替代 a-modal，兼容 Android 10 WebView） -->
      <n-modal
        class="token-import-modal"
        preset="card"
        closable
        style="max-height: 90vh"
        content-style="flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 16px 16px;"
        header-style="padding: 12px 16px 10px;"
        v-model:show="showImportForm"
      >
        <template #header>
          <div class="import-modal-header">
            <h2 class="import-modal-title">
              <NIcon>
                <Add></Add>
              </NIcon>
              添加游戏Token
            </h2>
            <div class="import-modal-actions">
              <n-button size="small" quaternary type="primary" title="从全量配置文件恢复账号与任务配置" @click="handleFullConfigImport">
                <template #icon>
                  <n-icon><DownloadOutline /></n-icon>
                </template>
                全量导入
              </n-button>
              <n-button size="small" quaternary type="primary" title="登录云端账号恢复配置" @click="showCloudSync = true">
                <template #icon>
                  <n-icon><CloudOutline /></n-icon>
                </template>
                云端账号同步
              </n-button>
            </div>
          </div>
        </template>

        <!-- 导入方式：桌面换行居中，窄屏横向滚动（吸顶，切换方式时不用来回滚） -->
        <div class="import-method-bar">
          <n-radio-group
            class="import-method-tabs"
            size="small"
            v-model:value="importMethod"
          >
            <n-radio-button value="wxQrcode">微信扫码</n-radio-button>
            <n-radio-button value="phone">手机号</n-radio-button>
            <n-radio-button value="yybQrcode">应用宝扫码</n-radio-button>
            <n-radio-button v-if="qqScanEnabled" value="qqQrcode">QQ扫码</n-radio-button>
            <n-radio-button value="douyinQrcode">抖音扫码</n-radio-button>
            <n-radio-button value="bin">BIN多角色</n-radio-button>
            <n-radio-button value="singlebin">BIN单角色</n-radio-button>
            <n-radio-button value="manual">手动输入</n-radio-button>
            <n-radio-button value="url">URL获取</n-radio-button>
          </n-radio-group>
        </div>

        <!-- 导入设置：分组 / 定时任务 / BIN 缓存统一归到一张浅底卡片里 -->
        <section class="import-settings">
          <div class="import-settings-head">
            <span class="import-settings-title">导入设置</span>
            <span class="import-settings-sub">对本次导入的所有账号生效</span>
          </div>

          <ClearBinCacheButton />

          <div v-if="importGroupOptions.length > 0" class="import-group-row">
            <span class="import-group-label">导入后加入分组</span>
            <n-select
              v-model:value="importGroupIds"
              class="import-group-select"
              multiple
              clearable
              size="small"
              max-tag-count="responsive"
              :options="importGroupOptions"
              placeholder="可选：勾选后，本次导入的账号会自动加入这些分组"
            />
          </div>

          <div v-if="importTaskOptions.length > 0" class="import-task-row">
            <div class="import-task-head">
              <span class="import-group-label">导入后加入定时任务</span>
              <template v-if="!importTaskCollapsed">
                <n-button text size="tiny" type="primary" @click="importTaskIds = scheduledTasks.filter(t => t.enabled).map(t => t.id)">全选</n-button>
                <n-button text size="tiny" @click="importTaskIds = []">全不选</n-button>
              </template>
              <div class="import-task-head-right">
                <span
                  class="import-task-summary"
                  :class="{ 'is-empty': importTaskIds.length === 0 }"
                >
                  已选 {{ importTaskIds.length }} / {{ enabledTaskCount }} 个任务
                </span>
                <n-button
                  text
                  size="tiny"
                  class="import-task-toggle"
                  @click="importTaskCollapsed = !importTaskCollapsed"
                >
                  <template #icon>
                    <n-icon :class="{ expanded: !importTaskCollapsed }"><ChevronDown /></n-icon>
                  </template>
                  {{ importTaskCollapsed ? "展开" : "收起" }}
                </n-button>
              </div>
            </div>
            <template v-if="!importTaskCollapsed">
              <n-checkbox-group v-model:value="importTaskIds">
                <div class="import-task-list">
                  <n-checkbox
                    v-for="task in scheduledTasks"
                    :key="task.id"
                    :value="task.id"
                    :disabled="!task.enabled"
                    :label="task.name + (task.enabled ? '' : '（已关闭）')"
                  />
                </div>
              </n-checkbox-group>
              <span v-if="importTaskIds.length === 0" class="import-task-hint">
                未勾选任何任务，导入的账号不会自动加入定时任务
              </span>
            </template>
          </div>
        </section>

        <!-- 当前导入方式的表单 -->
        <section class="import-form-area">
          <ManualTokenForm
            v-if="importMethod === 'manual'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></ManualTokenForm>
          <UrlTokenForm
            v-if="importMethod === 'url'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></UrlTokenForm>
          <WxQrcodeForm
            v-if="importMethod === 'wxQrcode'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></WxQrcodeForm>
          <PhoneTokenForm
            v-if="importMethod === 'phone'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></PhoneTokenForm>
          <YybQrcodeForm
            v-if="importMethod === 'yybQrcode'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
            @switch-wx="() => (importMethod = 'wxQrcode')"
          ></YybQrcodeForm>
          <QqImportForm
            v-if="qqScanEnabled && importMethod === 'qqQrcode'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></QqImportForm>
          <DouyinImportForm
            v-if="importMethod === 'douyinQrcode'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></DouyinImportForm>
          <BinTokenForm
            v-if="importMethod === 'bin'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></BinTokenForm>
          <single-bin-token-form
            v-if="importMethod === 'singlebin'"
            @cancel="() => (showImportForm = false)"
            @ok="handleImportOk"
          ></single-bin-token-form>
        </section>
      </n-modal>

      <!-- Token列表 -->
      <div v-if="tokenStore.hasTokens" class="tokens-section">
        <!-- 头部标题栏 -->
        <div class="section-header">
          <div class="header-row header-row-title">
            <div class="header-title-group">
              <h2>我的Token列表</h2>
              <n-tag size="small" type="info" round>{{ tokenStore.gameTokens.length }}个</n-tag>
            </div>
            <div class="header-actions">
              <n-button type="success" @click="goToDashboard" size="small">
                <template #icon>
                  <NIcon><List></List></NIcon>
                </template>
                批量功能
              </n-button>
              <n-button
                v-if="!showImportForm"
                type="primary"
                @click="showImportForm = true"
                size="small"
              >
                <template #icon>
                  <NIcon><Add></Add></NIcon>
                </template>
                添加Token
              </n-button>
              <n-dropdown :options="bulkOptions" @select="handleBulkAction" trigger="click">
                <n-button size="small">
                  <template #icon>
                    <NIcon><Menu></Menu></NIcon>
                  </template>
                  批量操作
                </n-button>
              </n-dropdown>
            </div>
          </div>
          <div class="header-row header-row-controls">
            <div class="controls-left">
              <n-radio-group size="small" v-model:value="viewMode">
                <n-radio-button value="list">列表</n-radio-button>
                <n-radio-button value="card">卡片</n-radio-button>
              </n-radio-group>
              <n-divider vertical style="height: 20px; margin: 0 8px;"></n-divider>
              <n-checkbox
                :checked="isAllSelected"
                :indeterminate="isIndeterminate"
                @update:checked="handleSelectAll"
                size="small"
              >
                全选
                <span v-if="selectedTokenIds.size > 0" class="selected-count">
                  ({{ selectedTokenIds.size }})
                </span>
              </n-checkbox>
              <n-divider vertical style="height: 20px; margin: 0 8px;"></n-divider>
              <div class="sort-buttons">
                <n-button
                  :type="sortConfig.field === 'name' ? 'primary' : 'default'"
                  @click="toggleSort('name')"
                  size="small"
                  quaternary
                >
                  名称 {{ getSortIcon("name") }}
                </n-button>
                <n-button
                  :type="sortConfig.field === 'server' ? 'primary' : 'default'"
                  @click="toggleSort('server')"
                  size="small"
                  quaternary
                >
                  服务器 {{ getSortIcon("server") }}
                </n-button>
                <n-button
                  :type="sortConfig.field === 'createdAt' ? 'primary' : 'default'"
                  @click="toggleSort('createdAt')"
                  size="small"
                  quaternary
                >
                  创建时间 {{ getSortIcon("createdAt") }}
                </n-button>
                <n-button
                  :type="sortConfig.field === 'lastUsed' ? 'primary' : 'default'"
                  @click="toggleSort('lastUsed')"
                  size="small"
                  quaternary
                >
                  最后使用 {{ getSortIcon("lastUsed") }}
                </n-button>
              </div>
            </div>
          </div>
        </div>

        <div v-if="viewMode === 'card'" class="tokens-grid">
          <a-card
            v-for="(token, index) in sortedTokens"
            :key="token.id"
            class="token-card"
            draggable="true"
            :class="{
              active: selectedTokenId === token.id,
              'multi-selected': selectedTokenIds.has(token.id),
            }"
            @click="selectToken(token)"
            @dragover="handleDragOver($event)"
            @dragstart="handleDragStart(index, $event)"
            @drop="handleDrop(index, $event)"
          >
            <template #title>
              <div class="account-title-row">
                <n-checkbox
                  :checked="selectedTokenIds.has(token.id)"
                  @click.stop
                  @update:checked="(checked) => handleTokenSelect(token.id, checked)"
                ></n-checkbox>
                <n-avatar
                  v-if="token.avatar"
                  round
                  fallback-src="/icons/xiaoyugan.png"
                  size="small"
                  :src="token.avatar"
                ></n-avatar>
                <span class="account-name" :title="token.name">{{ token.name }}</span>
                <a-tag
                  v-if="token.server"
                  :color="getServerTagColor(token.id)"
                >
                  {{ token.server }}
                </a-tag>
                <!-- 连接状态指示器 -->
                <a-badge
                  :status="getTokenStyle(token.id)"
                  :text="getConnectionStatusText(token.id)"
                ></a-badge>
                <!-- 自动刷新状态 -->
                <n-tag
                  size="small"
                  style="margin-left: 8px"
                  :type="getAutoRefreshStatusType(token.id)"
                >
                  {{ getAutoRefreshStatusText(token.id) }}
                </n-tag>
                <!-- 连接状态文字 -->
                <!-- <a-tag color="green">
                  {{ getConnectionStatusText(token.id) }}
                </a-tag> -->
              </div>
            </template>
            <template #extra>
              <n-dropdown
                :options="getTokenActions(token)"
                @select="(key) => handleTokenAction(key, token)"
                trigger="click"
              >
                <n-button text>
                  <template #icon>
                    <NIcon>
                      <EllipsisHorizontal></EllipsisHorizontal>
                    </NIcon>
                  </template>
                </n-button>
              </n-dropdown>
            </template>

            <template #default>
              <div class="token-display">
                <span class="token-label">Token:</span>
                <code class="token-value">{{ maskToken(token.token) }}</code>
              </div>

              <!-- 备注信息 -->
              <div
                v-if="editingRemark === token.id"
                class="token-remark token-remark-edit"
                @click.stop
              >
                <span class="remark-label">备注：</span>
                <n-input
                  autofocus
                  placeholder="添加备注信息..."
                  type="textarea"
                  v-model:value="tempRemarks[token.id]"
                  :rows="2"
                  @blur="saveRemark(token)"
                  @keyup.enter="saveRemark(token)"
                  @keyup.esc="cancelEditRemark()"
                ></n-input>
              </div>
              <div
                v-else
                class="token-remark"
                @click.stop="startEditRemark(token)"
              >
                <span class="remark-label">备注：</span>
                <span class="remark-value">{{
                  token.remark || "点击添加备注"
                }}</span>
                <NIcon style="margin-left: 4px; color: var(--text-tertiary)">
                  <Create></Create>
                </NIcon>
              </div>

              <a-button
                :loading="refreshingTokens.has(token.id)"
                @click.stop="refreshToken(token)"
              >
                <template #icon>
                  <NIcon>
                    <Refresh></Refresh>
                  </NIcon>
                </template>
                {{ token.sourceUrl ? "刷新" : "重新获取" }}
              </a-button>

              <div class="token-timestamps">
                <div class="timestamp-item">
                  <span class="timestamp-label">创建：</span>
                  <span class="timestamp-value">{{
                    formatTime(token.createdAt)
                  }}</span>
                </div>
                <div class="timestamp-item">
                  <span class="timestamp-label">使用：</span>
                  <span class="timestamp-value">{{
                    formatTime(token.lastUsed)
                  }}</span>
                </div>
              </div>

              <!-- 存储类型信息 -->
              <div class="storage-info">
                <div class="storage-item">
                  <span class="storage-label">存储类型：</span>
                  <n-tag
                    size="small"
                    :type="
                      token.importMethod === 'url'
                        || token.importMethod === 'bin'
                        || token.importMethod === 'wxQrcode'
                        || token.importMethod === 'yybQrcode' || token.importMethod === 'phone' || token.importMethod === 'qqQrcode' || token.importMethod === 'douyinQrcode'
                        || token.upgradedToPermanent
                        ? 'success'
                        : 'warning'
                    "
                  >
                    {{
                      token.importMethod === "url"
                        || token.importMethod === "bin"
                        || token.importMethod === "wxQrcode"
                        || token.importMethod === "yybQrcode" || token.importMethod === "phone" || token.importMethod === "qqQrcode" || token.importMethod === "douyinQrcode"
                        || token.upgradedToPermanent
                        ? "长期有效"
                        : "临时存储"
                    }}
                  </n-tag>
                </div>

                <!-- 升级选项（仅对临时存储的token显示） -->
                <div
                  v-if="
                    !(
                      token.importMethod === 'url'
                      || token.importMethod === 'bin'
                      || token.importMethod === 'wxQrcode'
                      || token.importMethod === 'yybQrcode' || token.importMethod === 'phone' || token.importMethod === 'qqQrcode' || token.importMethod === 'douyinQrcode'
                      || token.upgradedToPermanent
                    )
                  "
                  class="storage-upgrade"
                >
                  <n-button
                    ghost
                    size="tiny"
                    type="success"
                    @click.stop="upgradeTokenToPermanent(token)"
                  >
                    <template #icon>
                      <NIcon>
                        <Star></Star>
                      </NIcon>
                    </template>
                    升级为长期有效
                  </n-button>
                </div>
              </div>
            </template>
            <template #actions>
              <n-button
                block
                size="large"
                type="primary"
                :loading="connectingTokens.has(token.id)"
                @click="startTaskManagement(token)"
              >
                <template #icon>
                  <NIcon>
                    <Home></Home>
                  </NIcon>
                </template>
                进入控制台
              </n-button>
            </template>
          </a-card>
        </div>

        <!-- List View -->
        <div v-else class="tokens-list">
          <div
            v-for="(token, index) in sortedTokens"
            :key="token.id"
            class="token-list-item"
            :class="{ active: selectedTokenId === token.id, 'multi-selected': selectedTokenIds.has(token.id) }"
            draggable="true"
            @click="selectToken(token)"
            @dragover="handleDragOver($event)"
            @dragstart="handleDragStart(index, $event)"
            @drop="handleDrop(index, $event)"
          >
            <!-- 左侧：复选框 + 状态 -->
            <div class="item-left">
              <n-checkbox
                :checked="selectedTokenIds.has(token.id)"
                @click.stop
                @update:checked="(checked) => handleTokenSelect(token.id, checked)"
                class="item-checkbox"
              ></n-checkbox>
              <div class="item-status">
                <a-badge
                  :status="getTokenStyle(token.id)"
                  :text="getConnectionStatusText(token.id)"
                ></a-badge>
              </div>
            </div>

            <!-- 中间：主信息区 -->
            <div class="item-main">
              <div class="item-info-row">
                <n-avatar
                  v-if="token.avatar"
                  round
                  fallback-src="/icons/xiaoyugan.png"
                  :size="32"
                  :src="token.avatar"
                  class="item-avatar"
                ></n-avatar>
                <div class="item-text">
                  <div class="item-name-row">
                    <span class="item-name">{{ token.name }}</span>
                    <n-tag
                      v-if="token.server"
                      size="small"
                      :type="getServerTagType(token.id)"
                      round
                    >
                      {{ token.server }}
                    </n-tag>
                    <n-tag
                      size="small"
                      :type="getAutoRefreshStatusType(token.id)"
                      round
                    >
                      {{ getAutoRefreshStatusText(token.id) }}
                    </n-tag>
                  </div>
                  <div class="item-remark-row" @click.stop="startEditRemark(token)" v-if="editingRemark !== token.id">
                    <span class="remark-text">{{ token.remark || "添加备注..." }}</span>
                    <NIcon class="remark-icon"><Create></Create></NIcon>
                  </div>
                  <div class="item-remark-edit" @click.stop v-else>
                    <n-input
                      autofocus
                      placeholder="添加备注..."
                      size="tiny"
                      style="width: 180px"
                      v-model:value="tempRemarks[token.id]"
                      @blur="saveRemark(token)"
                      @keyup.enter="saveRemark(token)"
                      @keyup.esc="cancelEditRemark()"
                    ></n-input>
                  </div>
                </div>
              </div>
            </div>

            <!-- 右侧：标签 + 操作按钮 -->
            <div class="item-right">
              <n-tag
                size="small"
                :type="token.importMethod === 'url' || token.importMethod === 'bin' || token.importMethod === 'wxQrcode' || token.importMethod === 'yybQrcode' || token.importMethod === 'phone' || token.importMethod === 'qqQrcode' || token.importMethod === 'douyinQrcode' || token.upgradedToPermanent ? 'success' : 'warning'"
                round
              >
                {{ token.importMethod === "url" || token.importMethod === "bin" || token.importMethod === "wxQrcode" || token.importMethod === "yybQrcode" || token.importMethod === "phone" || token.importMethod === "qqQrcode" || token.importMethod === "douyinQrcode" || token.upgradedToPermanent ? "长期" : "临时" }}
              </n-tag>
              <n-button
                v-if="!(token.importMethod === 'url' || token.importMethod === 'bin' || token.importMethod === 'wxQrcode' || token.importMethod === 'yybQrcode' || token.importMethod === 'phone' || token.importMethod === 'qqQrcode' || token.importMethod === 'douyinQrcode' || token.upgradedToPermanent)"
                ghost
                size="tiny"
                type="success"
                @click.stop="upgradeTokenToPermanent(token)"
              >
                <template #icon><NIcon><Star></Star></NIcon></template>
              </n-button>
              <div class="item-actions">
                <n-button
                  size="tiny"
                  type="primary"
                  :loading="connectingTokens.has(token.id)"
                  @click.stop="startTaskManagement(token)"
                >
                  <template #icon><NIcon><Home></Home></NIcon></template>
                  控制台
                </n-button>
                <n-button
                  size="tiny"
                  :loading="refreshingTokens.has(token.id)"
                  @click.stop="refreshToken(token)"
                  quaternary
                >
                  <template #icon><NIcon><Refresh></Refresh></NIcon></template>
                </n-button>
                <n-dropdown
                  :options="getTokenActions(token)"
                  @select="(key) => handleTokenAction(key, token)"
                  trigger="click"
                >
                  <n-button circle size="tiny" @click.stop quaternary>
                    <template #icon><NIcon><EllipsisHorizontal></EllipsisHorizontal></NIcon></template>
                  </n-button>
                </n-dropdown>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 空状态 -->
      <a-empty v-if="!tokenStore.hasTokens && !showImportForm">
        <template #image>
          <i class="mdi:bed-empty"></i>
        </template>
        还没有导入任何Token
        <a-button
          type="link"
          @click="openshowImportForm"
        >
          打开Token管理
        </a-button>
      </a-empty>
    </div>

    <!-- 编辑Token模态框 -->
    <n-modal
      preset="card"
      style="width: 500px"
      title="编辑Token"
      v-model:show="showEditModal"
    >
      <n-form
        ref="editFormRef"
        label-placement="left"
        label-width="80px"
        :model="editForm"
        :rules="editRules"
      >
        <n-form-item label="名称" path="name">
          <n-input v-model:value="editForm.name"></n-input>
        </n-form-item>
        <n-form-item label="Token字符串" path="token">
          <n-input
            clearable
            placeholder="粘贴Token字符串..."
            type="textarea"
            v-model:value="editForm.token"
            :rows="3"
          ></n-input>
        </n-form-item>
        <n-form-item label="服务器">
          <n-input v-model:value="editForm.server"></n-input>
        </n-form-item>
        <n-form-item label="WebSocket地址">
          <n-input v-model:value="editForm.wsUrl"></n-input>
        </n-form-item>
        <n-form-item label="备注">
          <n-input
            placeholder="添加备注信息..."
            type="textarea"
            v-model:value="editForm.remark"
            :rows="2"
          ></n-input>
        </n-form-item>
      </n-form>

      <template #footer>
        <div class="modal-actions">
          <n-button @click="showEditModal = false"> 取消 </n-button>
          <n-button type="primary" @click="saveEdit"> 保存 </n-button>
        </div>
      </template>
    </n-modal>

    <!-- 云端配置同步弹窗 -->
    <CloudSyncModal v-model:show="showCloudSync" />
  </div>
</template>

<script setup>
import ManualTokenForm from "./manual.vue";
import UrlTokenForm from "./url.vue";
import BinTokenForm from "./bin.vue";
import singleBinTokenForm from "./singlebin.vue";
import WxQrcodeForm from "./wxqrcode.vue";
import YybQrcodeForm from "./yybqrcode.vue";
import PhoneTokenForm from "./phone.vue";
import QqImportForm from "./QqImportForm.vue";
import DouyinImportForm from "./DouyinImportForm.vue";

import { selectedTokenId, tokenGroups, useTokenStore } from "@/stores/tokenStore";
import {
  Add,
  ChevronDown,
  Copy,
  Create,
  DownloadOutline,
  EllipsisHorizontal,
  Home,
  List,
  Menu,
  Refresh,
  Star,
  SyncCircle,
  TrashBin,
  TimerOutline,
  CloudOutline,
} from "@vicons/ionicons5";
import { NIcon, useDialog, useMessage } from "naive-ui";
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { transformToken } from "@/utils/token";
import useIndexedDB from "@/hooks/useIndexedDB";
import { getBinBackupWithFallback, saveBinBackup } from "@/utils/binBackup";
import { g_utils } from "@/utils/bonProtocol";
import { useAutoRedirect, useAutoRedirectSettings, DEFAULT_START_PAGES } from "@/composables/useAutoRedirect";
import CloudSyncModal from "@/components/Common/CloudSyncModal.vue";
import ClearBinCacheButton from "@/components/Common/ClearBinCacheButton.vue";
import { downloadFile } from "@/utils/imageExport";
import { triggerFullConfigImport } from "@/utils/fullConfigImport";

// 接收路由参数
const props = defineProps({
  token: String,
  name: String,
  server: String,
  wsUrl: String,
  api: String,
  auto: Boolean,
});
const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer, clearAll } = useIndexedDB();
const router = useRouter();
const message = useMessage();
const dialog = useDialog();
const tokenStore = useTokenStore();

// 响应式数据（无Token时自动弹出导入窗口，对齐原 a-modal 的 default-visible 行为）
const showImportForm = ref(!tokenStore.hasTokens);
const isImporting = ref(false);
const showEditModal = ref(false);
const importFormRef = ref(null);
const urlFormRef = ref(null);
const editFormRef = ref(null);
const editingToken = ref(null);
const importMethod = ref("singlebin");

// QQ 扫码依赖外部授权服务（签名器只支持 linux/amd64），未部署前先隐藏入口。
// 恢复：把该常量改回 true，并确保中继已配置 QQ_SCAN_API_URL / QQ_SCAN_API_SECRET。
const qqScanEnabled = false;

// ===== 导入时选择分组：导入成功后自动把本次新增的账号加入所选分组 =====
const importGroupIds = ref([]);
const importSnapshotIds = ref(new Set());
const importGroupOptions = computed(() =>
  (tokenGroups.value || []).map((group) => ({
    label: `${group.name} (${tokenStore.getValidGroupTokenIds(group.id).length})`,
    value: group.id,
  })),
);

// ===== 导入时选择定时任务：导入成功后把本次新增的账号加入所选定时任务（多账号 + 勾选）=====
// 与批量日常页共用同一份 localStorage["scheduledTasks"]
const importTaskIds = ref([]);
const scheduledTasks = ref([]);
// 定时任务勾选区默认收起：任务多时不再挤占导入表单的可视高度（勾选状态不受收起影响）
const importTaskCollapsed = ref(true);
const enabledTaskCount = computed(
  () => (scheduledTasks.value || []).filter((t) => t.enabled).length,
);
const importTaskOptions = computed(() =>
  (scheduledTasks.value || []).map((t) => ({
    label: t.name + (t.enabled ? "" : "（已关闭）"),
    value: t.id,
    disabled: !t.enabled,
  })),
);

const loadScheduledTasksFromStorage = () => {
  try {
    const saved = localStorage.getItem("scheduledTasks");
    scheduledTasks.value = saved ? JSON.parse(saved) || [] : [];
  } catch {
    scheduledTasks.value = [];
  }
};

const saveScheduledTasksToStorage = () => {
  try {
    localStorage.setItem("scheduledTasks", JSON.stringify(scheduledTasks.value));
  } catch (e) {
    console.error("保存定时任务失败", e);
  }
};

/** 全量导入：与批量日常页「全量导入」共用同一份实现 */
const handleFullConfigImport = () => {
  triggerFullConfigImport({
    message,
    dialog,
    state: {
      scheduledTasks,
      saveScheduledTasks: saveScheduledTasksToStorage,
    },
  });
};

/** 导入成功：把本次新增的账号加入所选定时任务（addedTokens 为快照差集算出的新账号） */
const applyTasksToImportedTokens = (addedTokens) => {
  const taskIds = [...(importTaskIds.value || [])];
  if (taskIds.length === 0 || !addedTokens || addedTokens.length === 0) {
    importTaskIds.value = [];
    return;
  }
  const targetTasks = (scheduledTasks.value || []).filter((t) => taskIds.includes(t.id));
  let affected = 0;
  let total = 0;
  for (const task of targetTasks) {
    if (!task.selectedTokens) task.selectedTokens = [];
    let added = 0;
    for (const token of addedTokens) {
      if (task.selectedTokens.includes(token.id)) continue;
      task.selectedTokens.push(token.id);
      added++;
      total++;
    }
    if (added > 0) affected++;
  }
  importTaskIds.value = [];
  if (total > 0) {
    saveScheduledTasksToStorage();
    message.success(`已将 ${addedTokens.length} 个新账号加入 ${affected} 个定时任务`);
  }
};

/** 导入成功：把本次新增（导入前不存在的）账号加入所选分组 */
const applyGroupsToImportedTokens = () => {
  const groupIds = [...(importGroupIds.value || [])];
  const before = importSnapshotIds.value || new Set();
  const addedTokens = (tokenStore.gameTokens || []).filter(
    (token) => !before.has(token.id),
  );
  importSnapshotIds.value = new Set();
  importGroupIds.value = [];
  if (groupIds.length === 0 || addedTokens.length === 0) return;

  groupIds.forEach((groupId) => {
    addedTokens.forEach((token) => tokenStore.addTokenToGroup(groupId, token.id));
  });
  const names = groupIds
    .map((id) => (tokenGroups.value || []).find((group) => group.id === id)?.name)
    .filter(Boolean)
    .join("、");
  message.success(`已将 ${addedTokens.length} 个新账号加入分组：${names}`);
};

/** 各导入方式成功后的统一回调（原来只是关闭弹窗） */
const handleImportOk = () => {
  // 用快照差集算出本次新增账号，先加入所选定时任务，再加入所选分组
  const before = importSnapshotIds.value || new Set();
  const addedTokens = (tokenStore.gameTokens || []).filter(
    (token) => !before.has(token.id),
  );
  applyTasksToImportedTokens(addedTokens);
  applyGroupsToImportedTokens();
  showImportForm.value = false;
};

// 打开导入弹窗时记录当前账号快照，用于识别本次新增的账号
watch(
  showImportForm,
  (visible) => {
    if (visible) {
      importSnapshotIds.value = new Set(
        (tokenStore.gameTokens || []).map((token) => token.id),
      );
      loadScheduledTasksFromStorage();
      // 默认勾选全部「已开启」的定时任务（保留原「加入全部任务」行为，用户可手动取消勾选）
      importTaskIds.value = (scheduledTasks.value || [])
        .filter((t) => t.enabled)
        .map((t) => t.id);
      // 每次打开都回到「收起」状态（勾选结果不受影响，摘要里可见已选数量）
      importTaskCollapsed.value = true;
      return;
    }
    importGroupIds.value = [];
    importSnapshotIds.value = new Set();
    importTaskIds.value = [];
  },
  { immediate: true },
);

const refreshingTokens = ref(new Set());
const connectingTokens = ref(new Set());
// 多选状态管理
const selectedTokenIds = ref(new Set());
// 从 localStorage 读取上次的视图模式，默认为列表视图
const viewMode = ref(localStorage.getItem("tokenViewMode") || "list");
const dragIndex = ref(null);

// 备注编辑状态管理
const editingRemark = ref(null); // 当前正在编辑备注的tokenId
const tempRemarks = ref({}); // 临时保存编辑中的备注内容

// 监听视图模式变化，保存到localStorage
watch(viewMode, (newViewMode) => {
  localStorage.setItem("tokenViewMode", newViewMode);
});

// 排序状态管理 - 从localStorage读取上次的排序设置
const savedSortConfig = localStorage.getItem("tokenSortConfig");
const sortConfig = ref(
  savedSortConfig
    ? JSON.parse(savedSortConfig)
    : {
        field: "createdAt", // 排序字段：name, server, createdAt, lastUsed
        direction: "asc", // 排序方向：asc, desc
      },
);

// 排序后的游戏角色Token列表
const sortedTokens = computed(() => {
  if (sortConfig.value.field === "manual") {
    return tokenStore.gameTokens;
  }

  return [...tokenStore.gameTokens].sort((tokenA, tokenB) => {
    let valueA, valueB;

    // 根据排序字段获取比较值
    switch (sortConfig.value.field) {
      case "name":
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
        break;
      case "server":
        valueA = tokenA.server?.toLowerCase() || "";
        valueB = tokenB.server?.toLowerCase() || "";
        break;
      case "createdAt":
        valueA = new Date(tokenA.createdAt || 0).getTime();
        valueB = new Date(tokenB.createdAt || 0).getTime();
        break;
      case "lastUsed":
        valueA = new Date(tokenA.lastUsed || 0).getTime();
        valueB = new Date(tokenB.lastUsed || 0).getTime();
        break;
      default:
        valueA = tokenA.name?.toLowerCase() || "";
        valueB = tokenB.name?.toLowerCase() || "";
    }

    // 根据排序方向比较值
    if (valueA < valueB) {
      return sortConfig.value.direction === "asc" ? -1 : 1;
    }
    if (valueA > valueB) {
      return sortConfig.value.direction === "asc" ? 1 : -1;
    }
    return 0;
  });
});

// 全选状态计算
const isAllSelected = computed(() => {
  return (
    selectedTokenIds.value.size === sortedTokens.value.length &&
    sortedTokens.value.length > 0
  );
});

const isIndeterminate = computed(() => {
  return (
    selectedTokenIds.value.size > 0 &&
    selectedTokenIds.value.size < sortedTokens.value.length
  );
});

// 全选/取消全选处理
const handleSelectAll = (checked) => {
  if (checked) {
    selectedTokenIds.value = new Set(sortedTokens.value.map((t) => t.id));
  } else {
    selectedTokenIds.value = new Set();
  }
};

// 单个Token选择处理
const handleTokenSelect = (tokenId, checked) => {
  const newSet = new Set(selectedTokenIds.value);
  if (checked) {
    newSet.add(tokenId);
  } else {
    newSet.delete(tokenId);
  }
  selectedTokenIds.value = newSet;
};

// 切换排序
const toggleSort = (field) => {
  if (sortConfig.value.field === field) {
    // 如果点击的是当前排序字段，则切换排序方向
    sortConfig.value.direction
      = sortConfig.value.direction === "asc" ? "desc" : "asc";
  } else {
    // 如果点击的是新的排序字段，则默认升序
    sortConfig.value.field = field;
    sortConfig.value.direction = "asc";
  }

  // 保存排序设置到localStorage
  localStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));
};

// 获取排序图标
const getSortIcon = (field) => {
  if (sortConfig.value.field !== field)
    return null;
  return sortConfig.value.direction === "asc" ? "↑" : "↓";
};

const handleDragStart = (index, event) => {
  dragIndex.value = index;
  event.dataTransfer.effectAllowed = "move";
  // 可以在这里设置拖拽时的预览图等
};

const handleDragOver = (event) => {
  event.preventDefault(); // 允许放置
  event.dataTransfer.dropEffect = "move";
};

const handleDrop = (index, event) => {
  event.preventDefault();
  if (dragIndex.value === null || dragIndex.value === index)
    return;

  // 使用当前显示的列表（sortedTokens）来进行重新排序
  // 这样可以确保用户看到的顺序就是最终保存的顺序
  const currentTokens = [...sortedTokens.value];
  const draggedItem = currentTokens[dragIndex.value];

  // 移动元素
  currentTokens.splice(dragIndex.value, 1);
  currentTokens.splice(index, 0, draggedItem);

  // 更新 store
  tokenStore.gameTokens = currentTokens;

  // 切换到手动排序模式，防止自动排序打乱顺序
  sortConfig.value.field = "manual";
  // 保存排序设置
  localStorage.setItem("tokenSortConfig", JSON.stringify(sortConfig.value));

  dragIndex.value = null;
  message.success("Token 顺序已更新");
};

// 编辑表单
const editForm = reactive({
  name: "",
  token: "",
  server: "",
  wsUrl: "",
  remark: "",
});

const editRules = {
  name: [{ required: true, message: "请输入Token名称", trigger: "blur" }],
  token: [{ required: true, message: "请输入Token字符串", trigger: "blur" }],
};

const bulkOptions = [
  { label: "刷新所有Token", key: "refreshAll" },
  { label: "更新token信息", key: "updateInfo" },
  { label: "导出所有Token", key: "export" },
  { label: "导出选中账号BIN", key: "exportSelectedBins" },
  { label: "导入Token文件", key: "import" },
  { label: "清理过期Token", key: "clean" },
  { label: "断开所有连接", key: "disconnect" },
  { type: "divider", key: "d1" },
  { label: "删除选中账号", key: "deleteSelected" },
  { type: "divider", key: "d2" },
  { label: "清除所有Token", key: "clear" },
];

/**
 * 手动打开Token管理卡片
 */
const openshowImportForm = () => {
  showImportForm.value = true;
};

// 刷新Token
const refreshToken = async (token) => {
  refreshingTokens.value.add(token.id);

  // 设置自动刷新状态为待处理
  tokenStore.tokenAutoRefreshStatus[token.id] = {
    lastRefresh: Date.now(),
    status: "pending",
  };

  try {
    if (token.importMethod === "url") {
      // 有源URL的token - 从URL重新获取
      let response;

      const isLocalUrl
        = token.sourceUrl.startsWith(window.location.origin)
          || token.sourceUrl.startsWith("/")
          || token.sourceUrl.startsWith("http://localhost")
          || token.sourceUrl.startsWith("http://127.0.0.1");

      if (isLocalUrl) {
        response = await fetch(token.sourceUrl);
      } else {
        try {
          response = await fetch(token.sourceUrl, {
            method: "GET",
            headers: {
              Accept: "application/json",
            },
            mode: "cors",
          });
        } catch (corsError) {
          throw new Error(
            `跨域请求被阻止。请确保目标服务器支持CORS。错误详情: ${corsError.message}`,
          );
        }
      }

      if (!response.ok) {
        throw new Error(`请求失败: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      if (!data.token) {
        throw new Error("返回数据中未找到token字段");
      }

      // 更新token信息
      tokenStore.updateToken(token.id, {
        token: data.token,
        server: data.server || token.server,
        lastRefreshed: Date.now(),
      });

      // 更新自动刷新状态为成功
      tokenStore.tokenAutoRefreshStatus[token.id] = {
        lastRefresh: Date.now(),
        status: "success",
      };

      message.success("Token刷新成功");

      // 刷新成功后，无论当前是否有连接，都尝试重新连接以使用新token
      const updatedToken = tokenStore.gameTokens.find((t) => t.id === token.id);
      if (updatedToken) {
        // 如果当前有连接，先关闭
        if (tokenStore.getWebSocketStatus(token.id) === "connected") {
          tokenStore.closeWebSocketConnection(token.id);
        }
        // 延迟后重新连接
        setTimeout(() => {
          tokenStore.createWebSocketConnection(
            token.id,
            updatedToken.token, // 使用更新后的token
            token.wsUrl,
          );
        }, 500);
      }
    } else if (
      token.importMethod === "yybQrcode" || token.importMethod === "phone"
    ) {
      // 应用宝扫码导入的Token：通过应用宝协议服务免扫码重新登录（内部失败时自动回退本地BIN刷新）
      const yybSuccess = await tokenStore.attemptTokenRefresh(token.id, true);
      if (!yybSuccess) {
        throw new Error("应用宝免扫码刷新失败，请确认应用宝服务已启动或稍后再试");
      }
      message.success("Token刷新成功");
    } else if (
      token.importMethod === "wxQrcode"
      || token.importMethod === "bin"
      || token.importMethod === "phone"
      || token.importMethod === "qqQrcode"
      || token.importMethod === "douyinQrcode"
    ) {
      let userToken = await getArrayBuffer(token.id);
      let usedOldKey = false;
      if (!userToken) {
        userToken = await getArrayBuffer(token.name);
        usedOldKey = true;
      }
      if (!userToken) {
        // 兜底：从 localStorage 备份读取（云端恢复后 IndexedDB 可能为空），并回填 IndexedDB
        userToken = await getBinBackupWithFallback(token.id, token.name);
        if (userToken) {
          await storeArrayBuffer(token.id, userToken);
          saveBinBackup(token.id, userToken);
        }
      }
      if (!userToken) {
        throw new Error(`无法在本地存储中找到Token "${token.name}" 的原始数据，请重新导入Token`);
      }
      const newToken = await transformToken(userToken);
      tokenStore.updateToken(token.id, {
        token: newToken,
        lastRefreshed: Date.now(),
      });
      if (usedOldKey) {
        await storeArrayBuffer(token.id, userToken);
        await deleteArrayBuffer(token.name);
        console.log("已迁移IndexedDB数据:", token.name, "->", token.id);
      }

      // 更新自动刷新状态为成功
      tokenStore.tokenAutoRefreshStatus[token.id] = {
        lastRefresh: Date.now(),
        status: "success",
      };

      message.success("Token刷新成功");

      // 刷新成功后，无论当前是否有连接，都尝试重新连接以使用新token
      const updatedToken = tokenStore.gameTokens.find((t) => t.id === token.id);
      if (updatedToken) {
        // 如果当前有连接，先关闭
        if (tokenStore.getWebSocketStatus(token.id) === "connected") {
          tokenStore.closeWebSocketConnection(token.id);
        }
        // 延迟后重新连接
        setTimeout(() => {
          tokenStore.createWebSocketConnection(
            token.id,
            updatedToken.token, // 使用更新后的token
            token.wsUrl,
          );
        }, 500);
      }
    } else {
      // 清除自动刷新状态（手动导入的Token不支持自动刷新）
      delete tokenStore.tokenAutoRefreshStatus[token.id];

      dialog.info({
        title: "重新获取Token",
        content: `Token "${token.name}" 是通过微信扫码登录导入的，没有配置自动刷新地址。

请选择以下操作：
1. 重新手动导入新的Token
2. 尝试重新连接现有Token`,
        positiveText: "重新导入",
        negativeText: "重新连接",
        onPositiveClick: () => {
          showImportForm.value = true;
          importMethod.value = "manual";
          importForm.name = token.name;
          importForm.server = token.server;
          importForm.wsUrl = token.wsUrl;
        },
        onNegativeClick: () => {
          // 断开现有连接
          if (tokenStore.getWebSocketStatus(token.id) === "connected") {
            tokenStore.closeWebSocketConnection(token.id);
          }

          // 尝试重新连接
          setTimeout(() => {
            tokenStore.createWebSocketConnection(
              token.id,
              token.token,
              token.wsUrl,
            );
            message.info("正在尝试重新连接...");
          }, 500);
        },
      });
    }
  } catch (error) {
    console.error("刷新Token失败:", error);

    // 更新自动刷新状态为失败
    tokenStore.tokenAutoRefreshStatus[token.id] = {
      lastRefresh: Date.now(),
      status: "failed",
      error: error.message || "Token刷新失败",
    };

    message.error(error.message || "Token刷新失败");
  } finally {
    refreshingTokens.value.delete(token.id);
  }
};

// 升级Token为长期有效
const upgradeTokenToPermanent = (token) => {
  dialog.warning({
    title: "升级为长期有效",
    content: `确认要将Token "${token.name}" 升级为长期有效吗？升级后该Token将不会因24小时未使用而被自动清理。`,
    positiveText: "确认升级",
    negativeText: "取消",
    onPositiveClick: () => {
      const success = tokenStore.upgradeTokenToPermanent(token.id);
      if (success) {
        message.success(`Token "${token.name}" 已升级为长期有效！`);
      } else {
        message.error("升级失败，该Token可能已经是长期有效状态");
      }
    },
  });
};

const selectToken = (token, forceReconnect = false) => {
  // 如果有备注正在编辑，保存备注并取消编辑
  if (editingRemark.value) {
    saveCurrentRemark();
    return;
  }

  const isAlreadySelected = selectedTokenId.value === token.id;
  const connectionStatus = getConnectionStatus(token.id);

  // 降噪日志已移除

  // 如果已经选中且已连接，断开连接
  if (
    isAlreadySelected
    && connectionStatus === "connected"
    && !forceReconnect
  ) {
    // 断开连接
    tokenStore.closeWebSocketConnection(token.id);
    message.success(`已断开 ${token.name} 的连接`);
    return;
  }

  // 如果未选中但已连接，断开连接
  if (
    !isAlreadySelected
    && connectionStatus === "connected"
    && !forceReconnect
  ) {
    // 断开连接
    tokenStore.closeWebSocketConnection(token.id);
    message.success(`已断开 ${token.name} 的连接`);
    return;
  }

  // 如果已经选中但正在连接，也不执行操作
  if (
    isAlreadySelected
    && connectionStatus === "connecting"
    && !forceReconnect
  ) {
    message.info(`${token.name} 正在连接中...`);
    return;
  }

  // 选择token（带智能连接判断）
  const result = tokenStore.selectToken(token.id, forceReconnect);

  if (result) {
    if (forceReconnect) {
      message.success(`强制重连：${token.name}`);
    } else if (isAlreadySelected) {
      message.success(`重新连接：${token.name}`);
    } else {
      message.success(`已选择：${token.name}`);
    }
  } else {
    message.error(`选择Token失败：${token.name}`);
  }
};

const getConnectionStatus = (tokenId) => {
  return tokenStore.getWebSocketStatus(tokenId);
};

const getConnectionStatusText = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  const statusMap = {
    connected: "已连接",
    connecting: "连接中...",
    disconnected: "已断开",
    error: "连接错误",
    disconnecting: "断开中...",
  };
  return statusMap[status] || "未连接";
};

const getTokenStyle = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  const statusMap = {
    connected: "success",
    connecting: "warning",
    disconnected: "danger",
    error: "danger",
    disconnecting: "warning",
  };
  return statusMap[status] || "danger";
};

const getServerTagType = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  // 连接成功时服务器标签使用绿色，其他状态保持红色
  return status === "connected" ? "success" : "error";
};

const getServerTagColor = (tokenId) => {
  const status = getConnectionStatus(tokenId);
  // 连接成功时服务器标签使用绿色，其他状态保持红色
  return status === "connected" ? "green" : "red";
};

// 自动刷新状态相关方法
const getAutoRefreshStatus = (tokenId) => {
  return tokenStore.tokenAutoRefreshStatus[tokenId];
};

const getAutoRefreshStatusType = (tokenId) => {
  const status = tokenStore.tokenAutoRefreshStatus[tokenId];
  if (!status)
    return "default";

  const typeMap = {
    success: "success",
    failed: "error",
    pending: "warning",
  };

  return typeMap[status.status] || "default";
};

const getAutoRefreshStatusText = (tokenId) => {
  const status = tokenStore.tokenAutoRefreshStatus[tokenId];
  if (!status)
    return "正常";

  const statusMap = {
    success: "已自动刷新",
    failed: "自动刷新失败",
    pending: "刷新中...",
  };

  return statusMap[status.status] || "正常";
};

const getTokenActions = (token) => {
  const actions = [
    {
      label: "编辑",
      key: "edit",
      icon: () => h(NIcon, null, { default: () => h(Create) }),
    },
    {
      label: "复制Token",
      key: "copy",
      icon: () => h(NIcon, null, { default: () => h(Copy) }),
    },
    {
      label: "导出BIN",
      key: "export-bin",
      icon: () => h(NIcon, null, { default: () => h(DownloadOutline) }),
    },
  ];

  // 根据Token类型添加刷新选项
  if (token.importMethod === "url" && token.sourceUrl) {
    actions.push({
      label: "从URL刷新",
      key: "refresh-url",
      icon: () => h(NIcon, null, { default: () => h(SyncCircle) }),
    });
  } else {
    actions.push({
      label: "重新获取",
      key: "refresh",
      icon: () => h(NIcon, null, { default: () => h(Refresh) }),
    });
  }

  actions.push(
    { type: "divider" },
    {
      label: "删除",
      key: "delete",
      icon: () => h(NIcon, null, { default: () => h(TrashBin) }),
      props: { style: { color: "#e74c3c" } },
    },
  );

  return actions;
};

const handleTokenAction = async (key, token) => {
  switch (key) {
    case "edit":
      editToken(token);
      break;
    case "copy":
      copyToken(token);
      break;
    case "export-bin":
      exportTokenBin(token);
      break;
    case "refresh":
      // 重新获取Token
      refreshToken(token);
      break;
    case "refresh-url":
      // URL获取的Token刷新
      refreshToken(token);
      break;
    case "delete":
      deleteToken(token);
      break;
  }
};

// 读取账号的 BIN 原始数据（localStorage 备份 → IndexedDB）
const loadTokenBinData = async (token) => {
  let binData = await getBinBackupWithFallback(token.id, token.name);
  if (!binData) {
    try {
      binData = await getArrayBuffer(token.id);
    } catch (e) {
      console.warn("IndexedDB 读取 BIN 失败:", e);
    }
  }
  return binData;
};

// 与 bin 导入流程保持一致：把原始字节按 bon 协议解析后再重新 encode，
// 统一输出游戏原生的 lx 格式（"pl" 文件头 + lz4），保证游戏客户端能识别；
// 解析失败则返回 null（说明数据损坏或不是 bin）
const normalizeBinData = (binData) => {
  try {
    const binMsg = g_utils.parse(binData);
    let data = binMsg.getData();
    if (!data && binMsg._raw) {
      data = { ...binMsg._raw };
    }
    if (!data) {
      console.warn("[exportBin] bon 解析结果为空");
      return null;
    }
    return g_utils.encode(data, "lx");
  } catch (e) {
    console.warn("[exportBin] BIN 数据 bon 解析失败:", e);
    return null;
  }
};

// 构造 BIN 导出文件名：{区服}_{角色名}.bin（如 6837服_奔波儿灞.bin），过滤非法字符
const buildBinFileName = (token) => {
  const sanitize = (s) => String(s || "").replace(/[\\/:*?"<>|]/g, "_").trim();
  return `${sanitize(token.server) || "未知服"}_${sanitize(token.name) || token.id}.bin`;
};

// 导出单个账号的 BIN 文件
const exportTokenBin = async (token) => {
  try {
    const rawBin = await loadTokenBinData(token);
    if (!rawBin) {
      message.warning("未找到该账号的 BIN 数据（可能不是 Bin 导入或备份已丢失）");
      return;
    }

    const binData = normalizeBinData(rawBin);
    if (!binData) {
      message.error("该账号的 BIN 数据已损坏，无法导出（建议重新导入 Bin）");
      return;
    }

    const fileName = buildBinFileName(token);
    const blob = new Blob([new Uint8Array(binData)], {
      type: "application/octet-stream",
    });
    const ok = await downloadFile(blob, fileName);
    if (ok === false) {
      message.error("导出失败");
      return;
    }

    message.success(
      window.Capacitor !== undefined
        ? "BIN 文件已导出，请查看分享对话框保存"
        : `已导出: ${fileName}`,
    );
  } catch (error) {
    message.error(`导出 BIN 失败: ${error.message}`);
  }
};

// 批量导出勾选账号的 BIN 文件（每个账号一个 {区服}_{角色名}.bin）
const exportSelectedBins = async () => {
  if (selectedTokenIds.value.size === 0) {
    message.warning("请先勾选要导出 BIN 的账号");
    return;
  }

  const ids = [...selectedTokenIds.value];
  let exported = 0;
  const skipped = [];

  for (const id of ids) {
    const token = tokenStore.gameTokens.find((t) => t.id === id);
    if (!token) {
      skipped.push(id);
      continue;
    }

    try {
      const rawBin = await loadTokenBinData(token);
      if (!rawBin) {
        skipped.push(token.name || token.id);
        continue;
      }

      const binData = normalizeBinData(rawBin);
      if (!binData) {
        skipped.push(`${token.name || token.id}(BIN损坏)`);
        continue;
      }

      const fileName = buildBinFileName(token);
      const blob = new Blob([new Uint8Array(binData)], {
        type: "application/octet-stream",
      });
      const ok = await downloadFile(blob, fileName);
      if (ok !== false) {
        exported++;
      } else {
        skipped.push(token.name || token.id);
      }

      // 稍作间隔，避免浏览器拦截连续下载
      await new Promise((r) => setTimeout(r, 300));
    } catch (error) {
      console.error(`导出 ${token.name} 的 BIN 失败:`, error);
      skipped.push(token.name || token.id);
    }
  }

  if (exported > 0 && skipped.length === 0) {
    message.success(`已导出 ${exported} 个 BIN 文件`);
  } else if (exported > 0) {
    message.warning(`已导出 ${exported} 个 BIN 文件，${skipped.length} 个账号未找到 BIN 数据已跳过`);
  } else {
    message.warning("未能导出任何 BIN 文件（账号可能不是 Bin 导入或备份已丢失）");
  }
};

const editToken = (token) => {
  editingToken.value = token;
  Object.assign(editForm, {
    name: token.name,
    token: token.token,
    server: token.server || "",
    wsUrl: token.wsUrl || "",
    remark: token.remark || "",
  });
  showEditModal.value = true;
};

const saveEdit = async () => {
  if (!editFormRef.value || !editingToken.value)
    return;

  try {
    await editFormRef.value.validate();

    tokenStore.updateToken(editingToken.value.id, {
      name: editForm.name,
      token: editForm.token,
      server: editForm.server,
      wsUrl: editForm.wsUrl,
      remark: editForm.remark,
    });

    message.success("Token信息已更新");
    showEditModal.value = false;
    editingToken.value = null;
  } catch (error) {
    // 验证失败
  }
};

const copyToken = async (token) => {
  try {
    await navigator.clipboard.writeText(token.token);
    message.success("Token已复制到剪贴板");
  } catch (error) {
    message.error("复制失败");
  }
};

// 快速编辑备注功能
const startEditRemark = (token) => {
  editingRemark.value = token.id;
  tempRemarks.value[token.id] = token.remark || "";
};

// 保存备注的通用函数
const saveCurrentRemark = () => {
  if (!editingRemark.value)
    return;

  const editingTokenId = editingRemark.value;
  const remark = tempRemarks.value[editingTokenId] || "";
  tokenStore.updateToken(editingTokenId, {
    remark,
  });
  editingRemark.value = null;
  message.success("备注已保存");
};

const saveRemark = (token) => {
  saveCurrentRemark();
};

const cancelEditRemark = () => {
  editingRemark.value = null;
};

const deleteToken = (token) => {
  dialog.warning({
    title: "删除Token",
    content: `确定要删除Token "${token.name}" 吗？此操作无法恢复。`,
    positiveText: "确定删除",
    negativeText: "取消",
    onPositiveClick: async () => {
      await tokenStore.removeToken(token.id);
      message.success("Token已删除");
    },
  });
};

// 批量刷新所有URLToken
const refreshAllTokens = async () => {
  if (!tokenStore.gameTokens.length) {
    message.warning("没有可刷新的Token");
    return;
  }

  const tokensToRefresh = tokenStore.gameTokens.filter(
    (token) =>
      token.importMethod === "url"
      || token.importMethod === "wxQrcode"
      || token.importMethod === "yybQrcode"
      || token.importMethod === "bin"
      || token.importMethod === "phone"
      || token.importMethod === "qqQrcode"
      || token.importMethod === "douyinQrcode",
  );
  const manualTokens = tokenStore.gameTokens.filter(
    (token) => token.importMethod === "manual",
  );

  if (tokensToRefresh.length === 0) {
    message.warning("没有支持自动刷新的Token");
    return;
  }

  // 显示确认对话框
  dialog.warning({
    title: "批量刷新Token",
    content: `确定要刷新所有支持自动刷新的Token吗？\n\n共 ${tokensToRefresh.length} 个Token需要刷新`,
    positiveText: "开始刷新",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        let successCount = 0;
        let failCount = 0;
        const failedTokens = [];

        // 显示进度提示
        const loadingMessage = message.loading(
          `正在批量刷新Token (0/${tokensToRefresh.length})`,
          {
            duration: 0,
          },
        );

        for (let i = 0; i < tokensToRefresh.length; i++) {
          const token = tokensToRefresh[i];

          try {
            // 更新进度显示
            loadingMessage.content = `正在刷新Token (${i + 1}/${tokensToRefresh.length}): ${token.name}`;

            // 调用单个刷新函数
            await refreshToken(token);
            successCount++;
          } catch (error) {
            console.error(`刷新Token "${token.name}" 失败:`, error);
            failCount++;
            failedTokens.push({
              name: token.name,
              error: error.message || "未知错误",
            });
          }

          // 添加短暂延迟避免请求过于频繁，根据导入方式调整延迟
          const delayTime = token.importMethod === "url" ? 800 : 300; // URL请求延迟更长
          if (i < tokensToRefresh.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, delayTime));
          }
        }

        // 关闭进度提示
        loadingMessage.destroy();

        // 构建详细的失败信息
        let failMessage = "";
        if (failCount > 0) {
          failMessage = failedTokens.map((ft) => `- ${ft.name}: ${ft.error}`).join("\n");
        }

        // 显示结果
        if (failCount === 0) {
          message.success(`批量刷新完成！成功刷新 ${successCount} 个Token`);
        } else if (successCount === 0) {
          // 全部失败
          dialog.error({
            title: "批量刷新失败",
            content: `所有Token刷新失败 (共 ${failCount} 个)\n\n失败详情：\n${failMessage}`,
            positiveText: "知道了",
          });
        } else {
          // 部分失败
          dialog.warning({
            title: "批量刷新完成",
            content: `成功 ${successCount} 个，失败 ${failCount} 个\n\n失败详情：\n${failMessage}`,
            positiveText: "知道了",
          });
        }

        // 如果有手动导入的Token，提示用户
        if (manualTokens.length > 0) {
          setTimeout(() => {
            message.info(`${manualTokens.length} 个手动导入的Token需要手动刷新`);
          }, 1500);
        }
      } catch (error) {
        message.error(`批量刷新过程中发生错误: ${error.message}`);
      }
    },
  });
};

const handleBulkAction = (key) => {
  switch (key) {
    case "refreshAll":
      refreshAllTokens();
      break;
    case "updateInfo":
      updateAllTokenInfo();
      break;
    case "export":
      exportTokens();
      break;
    case "exportSelectedBins":
      exportSelectedBins();
      break;
    case "import":
      importTokenFile();
      break;
    case "clean":
      cleanExpiredTokens();
      break;
    case "disconnect":
      disconnectAll();
      break;
    case "deleteSelected":
      deleteSelectedTokens();
      break;
    case "clear":
      clearAllTokens();
      break;
  }
};

// 批量删除选中的Token
const deleteSelectedTokens = () => {
  if (selectedTokenIds.value.size === 0) {
    message.warning("请先选择要删除的账号");
    return;
  }

  const selectedCount = selectedTokenIds.value.size;
  dialog.warning({
    title: "批量删除账号",
    content: `确定要删除已选中的 ${selectedCount} 个账号吗？\n\n此操作将断开WebSocket连接并清除关联数据，操作不可撤销。`,
    positiveText: "确定删除",
    negativeText: "取消",
    onPositiveClick: async () => {
      let successCount = 0;
      let failCount = 0;

      const loadingMessage = message.loading(
        `正在删除账号 (0/${selectedCount})`,
        { duration: 0 },
      );

      for (const tokenId of selectedTokenIds.value) {
        try {
          loadingMessage.content = `正在删除账号 (${successCount + failCount + 1}/${selectedCount})`;
          await tokenStore.removeToken(tokenId);
          successCount++;
        } catch (error) {
          console.error(`删除Token失败:`, error);
          failCount++;
        }
      }

      loadingMessage.destroy();

      // 清空选择状态
      selectedTokenIds.value = new Set();

      if (failCount === 0) {
        message.success(`成功删除 ${successCount} 个账号`);
      } else {
        message.warning(`删除完成：成功 ${successCount} 个，失败 ${failCount} 个`);
      }
    },
  });
};

const exportTokens = async () => {
  try {
    const data = tokenStore.exportTokens();
    const dataStr = JSON.stringify(data, null, 2);
    const dataBlob = new Blob([dataStr], { type: "application/json" });

    // 使用通用下载函数：APK 环境走 Capacitor Filesystem + Share 分享，Web/EXE 走普通下载
    const ok = await downloadFile(dataBlob, `tokens_backup_${new Date().toISOString().split("T")[0]}.json`);
    if (ok === false) {
      message.error("导出失败");
      return;
    }

    message.success(
      window.Capacitor !== undefined
        ? "Token数据已导出，请查看分享对话框保存"
        : "Token数据已导出",
    );
  } catch (error) {
    message.error("导出失败");
  }
};

const importTokenFile = () => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json";
  input.onchange = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = JSON.parse(e.target.result);
          const result = tokenStore.importTokens(data);
          if (result.success) {
            message.success(result.message);
          } else {
            message.error(result.message);
          }
        } catch (error) {
          message.error("文件格式错误");
        }
      };
      reader.readAsText(file);
    }
  };
  input.click();
};

const cleanExpiredTokens = async () => {
  const count = await tokenStore.cleanExpiredTokens();
  message.success(`已清理 ${count} 个过期Token`);
};

const disconnectAll = () => {
  tokenStore.gameTokens.forEach((token) => {
    // 手动「断开全部」：关闭保活并强制断开，避免保活把连接又自动连回来
    if (token.keepAlive) {
      tokenStore.setTokenKeepAlive(token.id, false);
    }
    tokenStore.closeWebSocketConnection(token.id, { force: true });
  });
  message.success("所有连接已断开");
};

const clearAllTokens = () => {
  dialog.error({
    title: "清除所有Token",
    content: "确定要清除所有Token吗？此操作无法恢复！",
    positiveText: "确定清除",
    negativeText: "取消",
    onPositiveClick: async () => {
      await tokenStore.clearAllTokens();
      message.success("所有Token已清除");
    },
  });
};

// 一键连接更新所有token信息
const updateAllTokenInfo = async () => {
  if (tokenStore.gameTokens.length === 0) {
    message.warning("没有可更新的Token");
    return;
  }

  dialog.warning({
    title: "更新所有Token信息",
    content:
      "此操作将逐个连接所有Token，获取最新的角色名称和服务器信息，完成后自动断开连接。\n\n预计耗时：约3-5秒/个Token",
    positiveText: "开始更新",
    negativeText: "取消",
    onPositiveClick: async () => {
      try {
        let successCount = 0;
        let failCount = 0;
        const totalTokens = tokenStore.gameTokens.length;

        // 显示进度提示
        const loadingMessage = message.loading(
          `正在更新Token信息 (0/${totalTokens})`,
          {
            duration: 0,
          },
        );

        // 顺序处理每个token
        for (let i = 0; i < tokenStore.gameTokens.length; i++) {
          const token = tokenStore.gameTokens[i];

          // 更新进度显示
          loadingMessage.content = `正在更新Token信息 (${i + 1}/${totalTokens}): ${token.name}`;

          try {
            // 连接token获取角色信息
            await tokenStore.selectToken(token.id);

            // 等待1秒确保角色信息已获取（可根据实际情况调整）
            await new Promise((resolve) => setTimeout(resolve, 1000));

            // 断开连接
            tokenStore.closeWebSocketConnection(token.id);

            successCount++;
            message.success(`Token "${token.name}" 信息更新成功`);
          } catch (error) {
            console.error(`更新Token "${token.name}" 失败:`, error);
            failCount++;
            message.error(`Token "${token.name}" 信息更新失败`);
          }

          // 添加短暂延迟，避免服务器压力过大
          if (i < tokenStore.gameTokens.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }

        // 关闭进度提示
        loadingMessage.destroy();

        // 显示结果
        if (failCount === 0) {
          message.success(
            `所有Token信息更新完成！成功更新 ${successCount} 个Token`,
          );
        } else {
          message.warning(
            `Token信息更新完成，成功 ${successCount} 个，失败 ${failCount} 个`,
          );
        }
      } catch (error) {
        message.error(`更新过程中发生错误: ${error.message}`);
      }
    },
  });
};

const maskToken = (token) => {
  if (!token)
    return "";
  const len = token.length;
  if (len <= 8)
    return token;
  return `${token.substring(0, 4)}***${token.substring(len - 4)}`;
};

const formatTime = (timestamp) => {
  return new Date(timestamp).toLocaleString("zh-CN");
};

const goToDashboard = () => {
  router.push("/admin/batch-daily-tasks");
};

// 开始任务管理 - 直接跳转到游戏功能页面
const startTaskManagement = (token) => {
  // 选择token
  tokenStore.selectToken(token.id);

  // 显示提示信息
  message.success(`正在进入 ${token.name} 的游戏功能页面`);

  // 等待一小段时间确保token状态已更新，然后跳转到游戏功能页面
  setTimeout(() => {
    router.push("/admin/game-features");
  }, 300);
};

// URL参数处理函数
const handleUrlParams = async () => {
  // 检查是否通过URL传递了token参数
  if (props.token || props.api) {
    try {
      isImporting.value = true;
      let tokenResult = null;

      if (props.api) {
        // 通过API获取token
        // 降噪
        message.info("正在从API获取token...");

        const response = await fetch(props.api, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
          mode: "cors",
        });

        if (!response.ok) {
          throw new Error(
            `API请求失败: ${response.status} ${response.statusText}`,
          );
        }

        const data = await response.json();

        if (!data.token) {
          throw new Error("API返回数据中未找到token字段");
        }

        // 使用API获取的token
        tokenResult = tokenStore.importBase64Token(
          props.name || data.name || "通过API导入的Token",
          data.token,
          {
            server: props.server || data.server,
            wsUrl: props.wsUrl,
            sourceUrl: props.api,
            importMethod: "url",
          },
        );
      } else if (props.token) {
        // 直接使用URL中的token
        // 降噪
        message.info("正在导入token...");

        tokenResult = tokenStore.importBase64Token(
          props.name || "通过URL导入的Token",
          props.token,
          {
            server: props.server,
            wsUrl: props.wsUrl,
            importMethod: "url",
          },
        );
      }

      if (tokenResult && tokenResult.success) {
        message.success(`Token "${tokenResult.tokenName}" 导入成功！`);

        // 如果auto=true，自动选择并跳转到控制台
        if (props.auto && tokenResult.token) {
          tokenStore.selectToken(tokenResult.token.id);
          message.success("正在跳转到控制台...");
          setTimeout(() => {
            router.push("/admin/dashboard");
          }, 1500);
        } else {
          // 清除URL参数，避免重复处理
          router.replace("/tokens");
        }
      } else {
        throw new Error(tokenResult?.message || "Token导入失败");
      }
    } catch (error) {
      console.error("URL参数处理失败:", error);
      message.error(`导入失败: ${error.message}`);
      // 清除URL参数
      router.replace("/tokens");
    } finally {
      isImporting.value = false;
    }
  }
};

// 监听路由参数变化
watch(() => [props.token, props.api], handleUrlParams, { immediate: false });

// 自动跳转到批量日常页面（Token管理页独立开关，默认关闭）
const { countdown, startAutoRedirect, cancelAutoRedirect } = useAutoRedirect("tokens");

// 自动跳转设置（各页面独立，与导航栏/个人设置页共用同一配置）
const { pageStates: redirectPageStates, seconds: autoRedirectSeconds, startPage: defaultStartPage, togglePage: toggleRedirectPage, saveSeconds: saveRedirectSeconds, saveStartPage: saveDefaultStartPage } = useAutoRedirectSettings();

// 云端配置同步弹窗
const showCloudSync = ref(false);

// 生命周期
onMounted(async () => {
  tokenStore.initTokenStore();

  // 处理URL参数
  await handleUrlParams();

  // 如果没有token且没有URL参数，显示导入表单
  if (!tokenStore.hasTokens && !props.token && !props.api) {
    showImportForm.value = true;
  }

  // 有Token时按配置启动自动跳转倒计时（默认关闭）
  if (tokenStore.hasTokens) startAutoRedirect();
});
</script>

<style scoped lang="scss">
.token-import-page {
  min-height: 100vh;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  padding: var(--spacing-xl) 0;
}

/* 深色主题下的页面背景 */
[data-theme="dark"] .token-import-page {
  background: linear-gradient(135deg, #0f172a 0%, #1f2937 100%);
}

.container {
  max-width: 1200px;
  margin: 0 auto;
  padding: 0 var(--spacing-lg);
}

.page-header {
  text-align: center;
  margin-bottom: var(--spacing-2xl);
}

.header-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  color: white;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
}

.header-top {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
  position: relative;
  width: 100%;
  justify-content: center;
}

.theme-toggle {
  position: absolute;
  right: 0;
  background: rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.3);
}

.brand-logo {
  width: 64px;
  height: 64px;
  border-radius: var(--border-radius-medium);
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.2));
}

.header-content h1 {
  font-size: var(--font-size-3xl);
  font-weight: var(--font-weight-bold);
  margin: 0;
  color: #ffffff;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
}

.header-content p {
  font-size: var(--font-size-lg);
  margin: 0;
  color: rgba(255, 255, 255, 0.95);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}

.import-section {
  margin-bottom: var(--spacing-2xl);
}

.import-card {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-2xl);
  box-shadow: var(--shadow-large);
  max-width: 600px;
  margin: 0 auto;
}

.card-header {
  text-align: center;
  margin-bottom: var(--spacing-xl);

  h2 {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--spacing-sm);
    color: var(--text-primary);
    font-size: var(--font-size-xl);
    margin-bottom: var(--spacing-sm);
  }

  p {
    color: var(--text-secondary);
    margin: 0 0 var(--spacing-md) 0;
  }

  .subtitle {
    font-size: var(--font-size-md);
    color: var(--text-tertiary);
    margin: 0;
    font-weight: var(--font-weight-normal);
  }

  /* ✅ 始终横向滚动、不换行：原实现在宽屏下 wrap 会把第二排裁掉且无法滑动，
     导致「只显示前 3 个导入方式」（与批量日常页同一缺陷，统一样式口径）。 */
  .import-method-tabs {
    margin-top: var(--spacing-md);
    display: flex;
    justify-content: flex-start;
    flex-wrap: nowrap;
    gap: 4px;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding-bottom: 2px;
    touch-action: pan-x pan-y;
  }

  .import-method-tabs::-webkit-scrollbar {
    display: none;
  }

  .import-method-tabs .n-radio-button {
    flex: 0 0 auto;
    white-space: nowrap;
    font-size: 13px;
    padding: 0 10px;
  }

  @media (max-width: 480px) {
    .import-method-tabs {
      justify-content: flex-start;
      overflow-x: auto;
      flex-wrap: nowrap;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: none;
      padding-bottom: 2px;
    }

    .import-method-tabs::-webkit-scrollbar {
      display: none;
    }

    .import-method-tabs .n-radio-button {
      flex: 0 0 auto;
      font-size: 12px;
      padding: 0 8px;
    }
  }
}

.form-tips {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.form-tip {
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
}

.cors-tip {
  color: var(--warning-color);
  font-weight: var(--font-weight-medium);
}

.connection-actions {
  display: flex;
  gap: var(--spacing-xs);
  align-items: center;
}

/* 深色主题强制覆盖（与全局 data-theme 保持一致） */
[data-theme="dark"] .n-form-item-label,
[data-theme="dark"] .n-form-item-label__text {
  color: #ffffff !important;
}

[data-theme="dark"] .n-input__input,
[data-theme="dark"] .n-input__textarea {
  color: #ffffff !important;
  background-color: rgba(255, 255, 255, 0.1) !important;
}

[data-theme="dark"] .n-input__placeholder {
  color: rgba(255, 255, 255, 0.5) !important;
}

[data-theme="dark"] .n-card {
  background-color: rgba(255, 255, 255, 0.1) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .import-card {
  background: rgba(45, 55, 72, 0.9) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .import-card h2 {
  color: #ffffff !important;
}

[data-theme="dark"] .import-card .subtitle {
  color: rgba(255, 255, 255, 0.7) !important;
}

[data-theme="dark"] .n-collapse-item__header {
  color: #ffffff !important;
}

[data-theme="dark"] .n-collapse-item__content-wrapper {
  background-color: transparent !important;
}

[data-theme="dark"] .n-radio-button {
  color: #ffffff !important;
}

[data-theme="dark"] .n-radio-button--checked {
  background-color: rgba(16, 185, 129, 0.8) !important;
  color: #ffffff !important;
}

[data-theme="dark"] .form-tip {
  color: rgba(255, 255, 255, 0.6) !important;
}

.optional-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--spacing-md);
}

.form-actions {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  margin-top: var(--spacing-xl);
}

.tokens-section {
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  padding: var(--spacing-xl);
  box-shadow: var(--shadow-medium);
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - var(--spacing-2xl) * 4);
}

/* 深色主题下的列表区域背景 */
[data-theme="dark"] .tokens-section {
  background: rgba(45, 55, 72, 0.9);
  color: #ffffff;
}

/* 深色主题下的固定头部 */
[data-theme="dark"] .section-header {
  background: rgba(45, 55, 72, 0.9);
  border-bottom-color: rgba(255, 255, 255, 0.1);
}

/* 深色主题下列表项样式 */
[data-theme="dark"] .token-list-item {
  background: rgba(55, 65, 81, 0.6);
  border-color: rgba(75, 85, 99, 0.5);

  &:hover {
    background: rgba(75, 85, 99, 0.6);
    border-color: rgba(107, 114, 128, 0.5);
  }

  &.multi-selected {
    background: rgba(33, 150, 243, 0.15);
    border-color: rgba(33, 150, 243, 0.4);
  }
}

[data-theme="dark"] .item-name {
  color: #ffffff;
}

[data-theme="dark"] .remark-text {
  color: rgba(255, 255, 255, 0.7);
}

[data-theme="dark"] .header-row-title {
  border-bottom-color: rgba(255, 255, 255, 0.1);
}

.section-header {
  display: flex;
  flex-direction: column;
  gap: 0;
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg-primary);
  margin: calc(-1 * var(--spacing-xl)) calc(-1 * var(--spacing-xl)) var(--spacing-md);
  padding: var(--spacing-lg) var(--spacing-xl);
  border-bottom: 1px solid var(--border-light);

  h2 {
    color: var(--text-primary);
    font-size: 18px;
    font-weight: 600;
    margin: 0;
  }
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: nowrap;
  -webkit-overflow-scrolling: touch;
  flex-wrap: nowrap;
}

.tokens-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(350px, 1fr));
  gap: var(--spacing-lg);
  overflow-y: auto;
  padding-right: var(--spacing-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--border-medium) var(--bg-tertiary);
  flex: 1;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: var(--bg-tertiary);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--border-medium);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background: var(--border-dark);
  }
}

.token-card {
  border: 2px solid var(--border-light);
  border-radius: var(--border-radius-large);
  padding: var(--spacing-lg);
  cursor: pointer;
  transition: all var(--transition-normal);

  &:hover {
    box-shadow: var(--shadow-medium);
    transform: translateY(-2px);
  }

  &.active {
    border-color: var(--primary-color);
    box-shadow: 0 0 0 4px rgba(102, 126, 234, 0.1);
  }

  &.multi-selected {
    background: linear-gradient(135deg, #e3f2fd 0%, #bbdefb 100%);
    border-color: rgba(33, 150, 243, 0.4);
    box-shadow: 0 0 0 2px rgba(33, 150, 243, 0.15);
  }

  &.connected {
    border-left: 4px solid var(--success-color);
  }
}

.account-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;

  .account-name {
    flex: 0 1 auto;
    min-width: 0;
    font-size: var(--font-size-md);
    font-weight: var(--font-weight-semibold);
    color: var(--text-primary);
    line-height: 1.35;
    word-break: break-word;
  }
}

.token-card {
  :deep(.arco-card-header) {
    flex-wrap: wrap;
    row-gap: 4px;
  }

  :deep(.arco-card-header-title) {
    flex: 1 1 auto;
    min-width: 0;
  }
}

.tokens-list {
  overflow-y: auto;
  padding-right: var(--spacing-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--border-medium) var(--bg-tertiary);
  flex: 1;

  &::-webkit-scrollbar {
    width: 6px;
  }

  &::-webkit-scrollbar-track {
    background: var(--bg-tertiary);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb {
    background: var(--border-medium);
    border-radius: 3px;
  }

  &::-webkit-scrollbar-thumb:hover {
    background: var(--border-dark);
  }
}

// 列表项样式
.token-list-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  margin-bottom: 6px;
  background: var(--bg-primary);
  border: 1px solid var(--border-light);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.2s ease;

  &:hover {
    background: var(--bg-secondary);
    border-color: var(--border-medium);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
  }

  &.active {
    border-color: var(--primary-color);
    background: rgba(102, 126, 234, 0.05);
  }

  &.multi-selected {
    background: linear-gradient(135deg, #e3f2fd 0%, #bbdefb 100%);
    border-color: rgba(33, 150, 243, 0.4);
  }
}

.item-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.item-checkbox {
  flex-shrink: 0;
}

.item-status {
  min-width: 60px;
  font-size: 12px;
}

.item-main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.item-info-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.item-avatar {
  flex-shrink: 0;
}

.item-text {
  flex: 1;
  min-width: 0;
}

.item-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 2px;
}

.item-name {
  font-weight: 600;
  font-size: 14px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 200px;
}

.item-remark-row {
  display: flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  opacity: 0.7;
  transition: opacity 0.2s;

  &:hover {
    opacity: 1;
  }
}

.remark-text {
  font-size: 12px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 150px;
}

.remark-icon {
  font-size: 12px;
  color: var(--text-tertiary);
}

.item-remark-edit {
  display: flex;
  align-items: center;
}

.item-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.item-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

// 头部布局样式
.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.header-row-title {
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-light);
}

.header-row-controls {
  flex-wrap: wrap;
}

.header-title-group {
  display: flex;
  align-items: center;
  gap: 10px;

  h2 {
    font-size: 18px;
    font-weight: 600;
    color: var(--text-primary);
    margin: 0;
  }
}

.controls-left {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.sort-buttons {
  display: flex;
  align-items: center;
  gap: 2px;

  .n-button {
    font-size: 12px;
  }
}

.selected-count {
  color: var(--success-color);
  font-size: 12px;
  margin-left: 2px;
}

/* ===== 添加 Token 弹窗布局（自适应：桌面居中卡片 / 手机全宽可滚动） ===== */
.import-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
}

.import-modal-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 16px;
  line-height: 1.4;
  white-space: nowrap;
}

.import-modal-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

/* 导入方式：吸顶，桌面居中换行；窄屏横向滚动（不撑高弹窗） */
.import-method-bar {
  position: sticky;
  top: 0;
  z-index: 3;
  margin: 0 -16px 12px;
  padding: 2px 16px 10px;
  background: var(--n-card-color, var(--bg-primary));
  border-bottom: 1px solid var(--n-divider-color, rgba(128, 128, 128, 0.16));
}

/* ✅ 与上方第二套规则统一：始终单行横向滚动，避免宽屏下换行被裁切 */
.import-method-tabs {
  display: flex;
  flex-wrap: nowrap;
  justify-content: flex-start;
  gap: 4px;
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  padding-bottom: 2px;
  touch-action: pan-x pan-y;
}

.import-method-tabs::-webkit-scrollbar {
  display: none;
}

.import-method-tabs :deep(.n-radio-button) {
  flex: 0 0 auto;
  white-space: nowrap;
  font-size: 13px;
  padding: 0 10px;
}

/* 导入设置：分组 / 定时任务 / BIN 缓存归到同一张浅底卡片 */
.import-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  margin-bottom: 14px;
  background: var(--bg-secondary);
  border: 1px solid var(--n-divider-color, rgba(128, 128, 128, 0.14));
  border-radius: 10px;
}

.import-settings-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.import-settings-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.import-settings-sub {
  font-size: 12px;
  color: var(--text-tertiary);
}

.import-form-area {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* BIN 缓存提示块自带橙色底，嵌进设置卡片后去掉多余外边距即可 */
.import-settings :deep(.clear-bin-cache) {
  margin-bottom: 0;
}

@media (max-width: 640px) {
  .import-modal-actions :deep(.n-button) {
    font-size: 12px;
  }

  .import-task-head-right {
    margin-left: 0;
    width: 100%;
    justify-content: space-between;
  }

  .import-task-list {
    max-height: 104px;
  }
}

.token-info {
  flex: 1;
}

.token-name {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  margin: 0 0 var(--spacing-xs) 0;
}

.token-meta {
  display: flex;
  gap: var(--spacing-sm);
  flex-wrap: wrap;
}

.meta-item {
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--border-radius-small);
}

/* 导入时选择分组（已并入「导入设置」卡片，不再自带背景） */
.import-group-row {
  display: flex;
  align-items: center;
  gap: 8px 10px;
  flex-wrap: wrap;
  padding: 0;
  margin: 0;
  background: transparent;
  border-radius: 0;
}

.import-group-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  white-space: nowrap;
}

.import-group-select {
  flex: 1 1 240px;
  min-width: 180px;
}

.import-task-row {
  padding: 0;
  margin: 0;
  background: transparent;
  border-radius: 0;
}

.import-task-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px var(--spacing-md);
  margin-bottom: 6px;
}

.import-task-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  max-height: 132px;
  overflow-y: auto;
  padding: 2px 0;
}

.import-task-hint {
  display: block;
  margin-top: 6px;
  font-size: var(--font-size-sm);
  color: #c9a25a;
}

.import-task-head-right {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-left: auto;
}

.import-task-summary {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  white-space: nowrap;
}

.import-task-summary.is-empty {
  color: #c9a25a;
}

.import-task-toggle {
  flex: none;
}

.import-task-toggle :deep(.n-icon) {
  transition: transform 0.2s ease;
  transform: rotate(-90deg);
}

.import-task-toggle :deep(.n-icon.expanded) {
  transform: rotate(0deg);
}

.token-display {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-md);
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.token-label {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.token-value {
  font-family: monospace;
  font-size: var(--font-size-sm);
  color: var(--text-primary);
  flex: 1;
}

.connection-status {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-md);
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-tertiary);

  &.connected {
    background: var(--success-color);
  }

  &.connecting {
    background: var(--warning-color);
  }

  &.error {
    background: var(--error-color);
  }
}

.status-text {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.token-remark {
  margin: var(--spacing-sm) 0;
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-small);
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-xs);

  &:hover {
    background: var(--bg-secondary);
  }
}

.token-remark-edit {
  cursor: default;
  background: var(--bg-primary);
  border: 1px solid var(--border-medium);

  &:hover {
    background: var(--bg-primary);
  }
}

.remark-label {
  font-weight: var(--font-weight-medium);
  margin-right: var(--spacing-xs);
  color: var(--text-primary);
  flex-shrink: 0;
}

.remark-value {
  font-style: italic;
  flex: 1;
}

.token-timestamps {
  display: flex;
  justify-content: space-between;
  gap: var(--spacing-sm);
}

.timestamp-item {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.timestamp-label {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
}

.timestamp-value {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
}

.card-footer {
  border-top: 1px solid var(--border-light);
  padding-top: var(--spacing-md);
}

/* 连接状态指示器样式 */
.connection-indicator {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-left: var(--spacing-xs);
  position: relative;

  &.connected {
    background-color: #10b981;
    /* 绿色 - 已连接 */
    animation: pulse-green 2s infinite;
  }

  &.connecting {
    background-color: #f59e0b;
    /* 黄色 - 连接中 */
    animation: pulse-yellow 1s infinite;
  }

  &.disconnected {
    background-color: #6b7280;
    /* 灰色 - 已断开 */
  }

  &.error {
    background-color: #ef4444;
    /* 红色 - 连接错误 */
    animation: pulse-red 1s infinite;
  }
}

.connection-status {
  font-size: var(--font-size-xs);
  font-weight: 500;
  padding: 2px 6px;
  border-radius: 4px;

  &.connected {
    color: #10b981;
    background-color: rgba(16, 185, 129, 0.1);
  }

  &.connecting {
    color: #f59e0b;
    background-color: rgba(245, 158, 11, 0.1);
  }

  &.disconnected {
    color: #6b7280;
    background-color: rgba(107, 114, 128, 0.1);
  }

  &.error {
    color: #ef4444;
    background-color: rgba(239, 68, 68, 0.1);
  }
}

@keyframes pulse-green {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.5;
  }
}

@keyframes pulse-yellow {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.3;
  }
}

@keyframes pulse-red {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.6;
  }
}

.empty-state {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 400px;
  background: var(--bg-primary);
  border-radius: var(--border-radius-xl);
  box-shadow: var(--shadow-medium);
}

.modal-actions {
  display: flex;
  gap: var(--spacing-md);
  justify-content: flex-end;
}

@media (max-width: 768px) {
  .container {
    padding: 0 var(--spacing-md);
  }

  .tokens-grid {
    grid-template-columns: 1fr;
  }

  .optional-fields {
    grid-template-columns: 1fr;
  }

  .section-header {
    flex-direction: column;
    gap: var(--spacing-md);
    align-items: stretch;
  }

  .token-timestamps {
    flex-direction: column;
  }

  .storage-info {
    flex-direction: column;
    gap: var(--spacing-sm);
  }

  // 移动端头部布局优化
  .header-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .header-row-title {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .header-actions {
    width: 100%;
    flex-wrap: wrap;
    gap: 6px;
  }

  .controls-left {
    flex-wrap: wrap;
    gap: 6px;
  }

  .sort-buttons {
    flex-wrap: wrap;
    gap: 4px;
  }

  // 移动端列表项优化
  .token-list-item {
    flex-direction: column;
    align-items: flex-start;
    padding: 10px 12px;
    gap: 8px;
  }

  .item-left {
    width: 100%;
    justify-content: flex-start;
  }

  .item-main {
    width: 100%;
  }

  .item-info-row {
    gap: 8px;
  }

  .item-name {
    max-width: 120px;
    font-size: 13px;
  }

  .item-name-row {
    gap: 4px;
  }

  .item-right {
    width: 100%;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--border-light);
  }

  .item-actions {
    gap: 4px;
  }

  .remark-text {
    max-width: 100px;
  }

  .tokens-section {
    max-height: none;
    padding: var(--spacing-md);
  }

  .section-header {
    margin: calc(-1 * var(--spacing-md)) calc(-1 * var(--spacing-md)) var(--spacing-sm);
    padding: var(--spacing-md);
  }
}

// 小屏幕手机适配
@media (max-width: 480px) {
  .container {
    padding: 0 var(--spacing-sm);
  }

  .header-title-group h2 {
    font-size: 16px;
  }

  .item-name {
    max-width: 80px;
    font-size: 12px;
  }

  .item-avatar {
    display: none;
  }

  .item-status {
    min-width: 50px;
    font-size: 11px;
  }

  .remark-text {
    max-width: 80px;
    font-size: 11px;
  }

  .item-right {
    gap: 4px;
  }

  .sort-buttons .n-button {
    font-size: 11px;
    padding: 0 6px;
  }
}

/* 存储信息样式 */
.storage-info {
  margin-top: var(--spacing-md);
  padding-top: var(--spacing-md);
  border-top: 1px solid var(--border-light);
}

.storage-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-sm);
}

.storage-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium);
  min-width: 70px;
}

.storage-upgrade {
  margin-top: var(--spacing-xs);
}

:global([data-theme="dark"] .n-modal.token-import-modal) {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%) !important;
}

/* 弹窗自适应（Naive UI：class 直接应用在 .n-modal 卡片元素上）
 * 桌面：最宽 920px 居中卡片；窄窗口/手机：贴边留白、高度不超 90vh，内容区自己滚。
 * 内边距只由模板的 header-style / content-style 提供，这里不再覆盖，
 * 否则吸顶的「导入方式」栏负边距会对不齐。
 */
:global(.n-modal.token-import-modal) {
  width: 920px !important;
  max-width: calc(100vw - 32px) !important;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  overflow: hidden;
  z-index: 9999;
  -webkit-tap-highlight-color: transparent;
}

/* 内容区内滚动，避免表单超高时底部按钮不可见 */
:global(.n-modal.token-import-modal .n-card__content) {
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

@media (max-width: 768px) {
  :global(.n-modal.token-import-modal) {
    width: calc(100vw - 24px) !important;
    max-width: 100% !important;
  }
}

@media (max-width: 600px) {
  :global(.n-modal.token-import-modal) {
    width: calc(100vw - 12px) !important;
  }
}

[data-theme="dark"] .token-card {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
}
</style>
