<template>
  <n-modal
    :show="show"
    preset="card"
    title="💖 赞助支持"
    style="width: 92%; max-width: 760px;"
    :bordered="false"
    :mask-closable="true"
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="sponsor-wrap">
      <p class="sponsor-thanks">感谢您的支持！扫码赞助作者 ❤️</p>

      <div class="sponsor-grid">
        <!-- 二维码卡片：独立突出，移动端排在最前 -->
        <div class="sponsor-card sponsor-qr-card">
          <div class="sponsor-card__title">扫码赞助</div>
          <div class="sponsor-qr-box">
            <img
              v-if="!qrFailed"
              :src="sponsorQrcode"
              alt="赞助二维码"
              class="sponsor-qr-img"
              @error="qrFailed = true"
            />
            <div v-else class="sponsor-qr-fallback">
              <span style="font-size: 34px;">📱</span>
              <span>二维码加载失败</span>
              <span style="font-size: 12px; color: #999;">请通过 QQ 联系获取支付方式</span>
            </div>
          </div>
          <div class="sponsor-qq">
            <span>赞助后请加 QQ 领取激活码</span>
            <a href="tencent://message/?uin=1607863356&Site=&Menu=yes" class="sponsor-qq-num">1607863356</a>
          </div>
        </div>

        <!-- 信息卡片区 -->
        <div class="sponsor-info">
          <section class="sponsor-card">
            <div class="sponsor-card__title">🎁 激活码赞助方案</div>
            <div class="sponsor-plan-grid">
              <div class="sponsor-plan"><span class="sponsor-plan__price">10 元</span><span>= 1 个激活码</span></div>
              <div class="sponsor-plan"><span class="sponsor-plan__price">20 元</span><span>= 3 个激活码</span></div>
              <div class="sponsor-plan"><span class="sponsor-plan__price">30 元</span><span>= 5 个激活码</span></div>
            </div>
            <p class="sponsor-note">每人最高 5 个激活码，避免倒卖</p>
          </section>

          <section class="sponsor-card">
            <div class="sponsor-card__title">🔄 续费收费标准</div>
            <div class="sponsor-plan-grid">
              <div class="sponsor-plan"><span class="sponsor-plan__price">包月</span><span>2 元</span></div>
              <div class="sponsor-plan"><span class="sponsor-plan__price">包年</span><span>20 元</span></div>
            </div>
          </section>

          <section class="sponsor-card">
            <div class="sponsor-card__title">📥 获取方式</div>
            <ol class="sponsor-steps">
              <li>赞助后发送截图兑换激活码</li>
              <li>或扫码支付，发送订单号 + 微信支付截图兑换</li>
            </ol>
          </section>

          <section class="sponsor-card sponsor-card--tip">
            <div class="sponsor-card__title">✅ 本次调整说明</div>
            <ul class="sponsor-tips">
              <li>本次调整<strong>不影响所有旧版本</strong>，旧版本可正常继续使用，原有激活码保持不变</li>
              <li>激活码上新增了 <b>有效期至</b> 字段，可继续使用新版</li>
              <li>到期后才会无法使用新版本，可续费延长有效期</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { ref } from 'vue';
import { NModal } from 'naive-ui';
import sponsorQrcode from '@/assets/sponsor-qrcode.png';

defineProps({
  show: { type: Boolean, default: false },
});
const emit = defineEmits(['update:show']);

const qrFailed = ref(false);
</script>

<style scoped>
.sponsor-wrap {
  max-height: min(78vh, 680px);
  overflow-y: auto;
  padding: 2px 4px 4px;
}
.sponsor-thanks {
  text-align: center;
  color: var(--n-text-color-2, #666);
  font-size: 14px;
  margin: 0 0 16px;
}
.sponsor-grid {
  display: grid;
  grid-template-columns: minmax(220px, 260px) 1fr;
  gap: 14px;
  align-items: start;
}
.sponsor-info {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  align-content: start;
}
.sponsor-card {
  background: linear-gradient(135deg, rgba(255, 248, 240, .95), rgba(255, 252, 248, .9));
  border: 1px solid rgba(230, 126, 34, .18);
  border-radius: 12px;
  padding: 14px 16px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, .04);
}
:global(html.dark) .sponsor-card {
  background: rgba(255, 255, 255, .04);
  border-color: rgba(230, 126, 34, .3);
}
.sponsor-card__title {
  font-weight: 700;
  font-size: 14px;
  color: #e67e22;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.sponsor-qr-card {
  text-align: center;
  position: sticky;
  top: 0;
}
.sponsor-qr-box {
  width: 100%;
  aspect-ratio: 1 / 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  border-radius: 10px;
  padding: 10px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, .08);
}
.sponsor-qr-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 6px;
}
.sponsor-qr-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: #999;
  font-size: 13px;
}
.sponsor-qq {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #666;
}
.sponsor-qq-num {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 1px;
  color: #c0392b;
  text-decoration: none;
}
.sponsor-plan-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 8px;
}
.sponsor-plan {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 10px 6px;
  border-radius: 8px;
  background: rgba(230, 126, 34, .08);
  font-size: 12px;
  color: #555;
}
.sponsor-plan__price {
  font-size: 15px;
  font-weight: 800;
  color: #e74c3c;
}
.sponsor-note {
  margin: 10px 0 0;
  text-align: center;
  font-size: 12px;
  color: #999;
}
.sponsor-steps,
.sponsor-tips {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.7;
  color: #444;
}
.sponsor-steps li,
.sponsor-tips li { margin-bottom: 4px; }
.sponsor-tips b { color: #e74c3c; }
.sponsor-card--tip { grid-column: 1 / -1; }

@media (max-width: 720px) {
  .sponsor-grid { grid-template-columns: 1fr; }
  .sponsor-info { grid-template-columns: 1fr; }
  .sponsor-qr-card { position: static; }
  .sponsor-qr-box { max-width: 260px; margin: 0 auto; }
  .sponsor-card--tip { grid-column: auto; }
}
</style>
