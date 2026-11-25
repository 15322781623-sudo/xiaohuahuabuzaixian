<template>
  <n-modal
    :show="show"
    preset="card"
    title="💖 赞助支持"
    style="width: 92%; max-width: 780px;"
    :bordered="false"
    :mask-closable="true"
    @update:show="(v) => emit('update:show', v)"
  >
    <div class="sponsor-wrap">
      <p class="sponsor-thanks">感谢您的支持！扫码赞助作者 ❤️</p>

      <!-- 主推区：二维码 + 永久卡 -->
      <div class="sponsor-hero">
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
              <span class="sponsor-qr-fallback__tip">请通过 QQ 联系获取支付方式</span>
            </div>
          </div>
          <div class="sponsor-qq">
            <span>赞助后请加 QQ 领取激活码</span>
            <a href="tencent://message/?uin=1607863356&Site=&Menu=yes" class="sponsor-qq-num">1607863356</a>
          </div>
        </div>

        <section class="sponsor-card sponsor-card--permanent">
          <div class="sponsor-card__title">
            <span>🎖️ 永久卡（一次买断）</span>
            <span class="sponsor-badge">推荐</span>
          </div>
          <div class="sponsor-permanent-plans">
            <div class="sponsor-permanent-plan">
              <span class="sponsor-permanent-price">¥99</span>
              <span class="sponsor-permanent-name">1 个永久激活码</span>
              <span class="sponsor-permanent-desc">单设备买断</span>
            </div>
            <div class="sponsor-permanent-plan sponsor-permanent-plan--best">
              <span class="sponsor-permanent-price">¥188</span>
              <span class="sponsor-permanent-name">2 个永久激活码</span>
              <span class="sponsor-permanent-desc">折合 94 元/个，省 10 元</span>
            </div>
          </div>
          <ul class="sponsor-tips">
            <li>更新服务<b>永久有效</b>（有效期至 <b>2999-12-01</b>），无需再按年/月续费</li>
            <li>含 <b>云端配置同步</b> 权限，开通与授权请联系客服</li>
            <li>已购买过 <b>年卡</b> 的用户可抵扣 <b>20 元</b>：99 元档补 <b>79 元</b>、188 元档补 <b>168 元</b>（凭年卡订单/到期记录联系客服）</li>
            <li>每个激活码绑定 <b>1 台设备</b>，<b>不可转接给他人</b>，更换设备需联系客服核实</li>
          </ul>
        </section>
      </div>

      <!-- 次级信息：三列 -->
      <div class="sponsor-grid-3">
        <section class="sponsor-card">
          <div class="sponsor-card__title">🎁 激活码赞助方案</div>
          <div class="sponsor-plan-list">
            <div class="sponsor-plan-row">
              <span class="sponsor-plan__price">10 元</span>
              <span class="sponsor-plan__desc">= 1 个激活码</span>
            </div>
            <div class="sponsor-plan-row">
              <span class="sponsor-plan__price">20 元</span>
              <span class="sponsor-plan__desc">= 3 个激活码</span>
            </div>
            <div class="sponsor-plan-row">
              <span class="sponsor-plan__price">30 元</span>
              <span class="sponsor-plan__desc">= 5 个激活码</span>
            </div>
          </div>
          <p class="sponsor-note">每人最高 5 个激活码，避免倒卖</p>
        </section>

        <section class="sponsor-card">
          <div class="sponsor-card__title">🔄 续费收费标准</div>
          <div class="sponsor-plan-list">
            <div class="sponsor-plan-row">
              <span class="sponsor-plan__price">包月</span>
              <span class="sponsor-plan__desc">2 元 / 月</span>
            </div>
            <div class="sponsor-plan-row">
              <span class="sponsor-plan__price">包年</span>
              <span class="sponsor-plan__desc">20 元 / 年</span>
            </div>
          </div>
          <p class="sponsor-note">永久卡无需续费</p>
        </section>

        <section class="sponsor-card">
          <div class="sponsor-card__title">📥 获取方式</div>
          <ol class="sponsor-steps">
            <li>赞助后发送截图兑换激活码</li>
            <li>或扫码支付，发送订单号 + 微信支付截图兑换</li>
          </ol>
          <p class="sponsor-note">永久卡请备注是否年卡抵扣</p>
        </section>
      </div>

      <section class="sponsor-card sponsor-card--tip">
        <div class="sponsor-card__title">✅ 本次调整说明</div>
        <ul class="sponsor-tips">
          <li>本次调整<strong>不影响所有旧版本</strong>，旧版本可正常继续使用，原有激活码保持不变</li>
          <li>激活码上新增了 <b>有效期至</b> 字段，可继续使用新版</li>
          <li>到期后才会无法使用新版本，可续费延长有效期</li>
        </ul>
      </section>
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
  max-height: min(80vh, 720px);
  overflow-y: auto;
  padding: 2px 4px 4px;
}
.sponsor-thanks {
  text-align: center;
  color: var(--n-text-color-2, #666);
  font-size: 13px;
  margin: 0 0 12px;
}

/* 主推区：二维码 + 永久卡 */
.sponsor-hero {
  display: grid;
  grid-template-columns: minmax(210px, 248px) minmax(0, 1fr);
  gap: 12px;
  align-items: stretch;
}
.sponsor-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 12px;
  align-items: stretch;
}

.sponsor-card {
  display: flex;
  flex-direction: column;
  background: linear-gradient(135deg, rgba(255, 248, 240, .95), rgba(255, 252, 248, .9));
  border: 1px solid rgba(230, 126, 34, .18);
  border-radius: 11px;
  padding: 12px 14px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, .04);
}
:global(html.dark) .sponsor-card {
  background: rgba(255, 255, 255, .04);
  border-color: rgba(230, 126, 34, .3);
}
.sponsor-card__title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 700;
  color: #e67e22;
}

/* 二维码 */
.sponsor-qr-card {
  text-align: center;
}
.sponsor-qr-box {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  background: #fff;
  border-radius: 10px;
  padding: 10px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, .08);
}
.sponsor-qr-img {
  width: 100%;
  height: 100%;
  max-height: 190px;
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
.sponsor-qr-fallback__tip {
  font-size: 12px;
  color: #999;
}
.sponsor-qq {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 12px;
  font-size: 12px;
  color: #666;
}
.sponsor-qq-num {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: 1px;
  color: #c0392b;
  text-decoration: none;
}

/* 永久卡主推 */
.sponsor-card--permanent {
  border-color: rgba(230, 126, 34, .45);
  background: linear-gradient(135deg, rgba(255, 244, 230, .98), rgba(255, 250, 240, .95));
}
:global(html.dark) .sponsor-card--permanent {
  background: rgba(230, 126, 34, .08);
  border-color: rgba(230, 126, 34, .55);
}
.sponsor-badge {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.6;
  color: #fff;
  background: linear-gradient(135deg, #e67e22, #e74c3c);
}
.sponsor-permanent-plans {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 2px 0 10px;
}
.sponsor-permanent-plan {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 12px;
  border-radius: 9px;
  background: rgba(230, 126, 34, .07);
  border: 1px solid rgba(230, 126, 34, .16);
}
.sponsor-permanent-plan--best {
  border-color: rgba(231, 76, 60, .32);
  background: rgba(231, 76, 60, .06);
}
.sponsor-permanent-price {
  font-size: 26px;
  font-weight: 900;
  line-height: 1;
  color: #e74c3c;
}
.sponsor-permanent-name {
  font-size: 12px;
  font-weight: 700;
  color: #444;
}
.sponsor-permanent-desc {
  font-size: 11px;
  color: #999;
}
:global(html.dark) .sponsor-permanent-sub { color: #aaa; }
:global(html.dark) .sponsor-permanent-sub b { color: #ddd; }

/* 三列档位 */
.sponsor-plan-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.sponsor-plan-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  border-radius: 8px;
  background: rgba(230, 126, 34, .08);
}
.sponsor-plan__price {
  font-size: 14px;
  font-weight: 800;
  color: #e74c3c;
}
.sponsor-plan__desc {
  font-size: 11px;
  color: #666;
}
:global(html.dark) .sponsor-plan__desc { color: #bbb; }

.sponsor-note {
  margin: auto 0 0;
  padding-top: 8px;
  font-size: 11px;
  color: #999;
  text-align: center;
}
.sponsor-steps,
.sponsor-tips {
  margin: 0;
  padding-left: 16px;
  font-size: 12px;
  line-height: 1.6;
  color: #444;
}
.sponsor-steps li,
.sponsor-tips li { margin-bottom: 4px; }
.sponsor-tips b { color: #e74c3c; }
.sponsor-card--permanent .sponsor-tips {
  line-height: 1.85;
}
:global(html.dark) .sponsor-steps,
:global(html.dark) .sponsor-tips,
:global(html.dark) .sponsor-qq { color: #bbb; }

/* 说明卡片 */
.sponsor-card--tip {
  margin-top: 12px;
}

@media (max-width: 720px) {
  .sponsor-hero { grid-template-columns: 1fr; }
  .sponsor-grid-3 { grid-template-columns: 1fr; }
  .sponsor-qr-card {
    width: 100%;
    max-width: 300px;
    margin: 0 auto;
  }
  .sponsor-qr-box { flex: none; }
  .sponsor-qr-img {
    width: auto;
    max-width: 100%;
    max-height: 220px;
  }
  .sponsor-permanent-price { font-size: 24px; }
}

@media (max-width: 520px) {
  .sponsor-permanent-plans { grid-template-columns: 1fr; }
}
</style>
