const yu = Gs("ds3Store", {
    state: () => ({
        ds3DeviceInfo: {
            currentUacMode: 0,
            currentEqModeIndex: 0,
            eqEnable: !1,
            eqModeInfo: [],
            eqModeCount: 0,
            volume: 0,
            leds: [],
            ledSwitch: 0,
            gainMode: 0,
            filterMode: 0,
            gameMode: 0,
            dsdMode: 0,
            sampleRate: 44100,
            upsampleEnable: !1
        },
        volumeInitialized: !1
    }),
    actions: {
        clearDeviceInfo() {
            this.ds3DeviceInfo = {
                currentUacMode: 0,
                currentEqModeIndex: 0,
                eqEnable: !1,
                eqModeInfo: [],
                eqModeCount: 0,
                volume: 0,
                leds: [],
                ledSwitch: 0,
                gainMode: 0,
                filterMode: 0,
                gameMode: 0,
                dsdMode: 0,
                sampleRate: 44100,
                firmwareVersion: "",
                upsampleEnable: !1
            }
        },
        _setVolume(e) {
            this.ds3DeviceInfo.volume = e
        },
        _ensureEqMode(e) {
            Array.isArray(this.ds3DeviceInfo.eqModeInfo) || (this.ds3DeviceInfo.eqModeInfo = []);
            const n = this.ds3DeviceInfo.eqModeInfo[e];
            if (n)
                return n;
            const s = this._getFixedCustomEqModeMeta(e)
              , r = {
                index: e,
                mode: e,
                gain: 0,
                name: s?.name ?? "",
                nameKey: s?.nameKey ?? "",
                nameRaw: s?.nameRaw ?? "",
                bandList: []
            };
            return this.ds3DeviceInfo.eqModeInfo[e] = r,
            r
        },
        _ensureLed(e) {
            return Array.isArray(this.ds3DeviceInfo.leds) || (this.ds3DeviceInfo.leds = []),
            this.ds3DeviceInfo.leds[e] || (this.ds3DeviceInfo.leds[e] = {
                index: e,
                name: "",
                r: 0,
                g: 0,
                b: 0,
                status: 0,
                color: "#FF4D00"
            }),
            this.ds3DeviceInfo.leds[e]
        },
        _mergeLed(e, n) {
            const r = {
                ...this._ensureLed(e),
                ...n
            };
            this.ds3DeviceInfo.leds[e] = r
        },
        _setSampleFormat(e, n) {
            this.ds3DeviceInfo.sampleRate = e,
            this.ds3DeviceInfo.dsdMode = n
        },
        _setEqEnable(e, n, s) {
            typeof e == "number" ? this.ds3DeviceInfo.eqEnable = e === 1 : this.ds3DeviceInfo.eqEnable = !!e,
            n !== void 0 && (this.ds3DeviceInfo.eqEnableMode = n),
            s !== void 0 && (this.ds3DeviceInfo.lastEqEnableStatus = s)
        },
        _setUpsampleEnable(e) {
            typeof e == "number" ? this.ds3DeviceInfo.upsampleEnable = e === 1 : this.ds3DeviceInfo.upsampleEnable = !!e
        },
        _setEqModeCount(e, n) {
            this.ds3DeviceInfo.eqModeCount = {
                total: e,
                predefined: n
            }
        },
        _setEqModeInfo(e, n, s, r, a) {
            const o = this._ensureEqMode(e);
            o.index = e,
            o.mode = e,
            o.gain = n;
            const i = this._getFixedCustomEqModeMeta(e);
            if (i) {
                o.name = i.name,
                o.nameKey = i.nameKey,
                o.nameRaw = i.nameRaw;
                return
            }
            o.name = s ?? "",
            r !== void 0 && (o.nameKey = r ?? ""),
            a !== void 0 && (o.nameRaw = a ?? "")
        },
        _getFixedCustomEqModeMeta(e) {
            if (![7, 8, 9].includes(e))
                return null;
            const n = e - 6
              , s = `eq.presetNames.custom${n}`;
            return {
                name: Ye.global.t(s),
                nameKey: s,
                nameRaw: `Custom${n}`
            }
        },
        _getEqPresetNameKey(e) {
            const n = (e ?? "").trim();
            if (!n)
                return null;
            const s = n.toLowerCase()
              , r = {
                preset: "eq.presetNames.preset",
                jazz: "eq.presetNames.jazz",
                pop: "eq.presetNames.pop",
                rock: "eq.presetNames.rock",
                classic: "eq.presetNames.classic",
                clasic: "eq.presetNames.classic",
                "r&b": "eq.presetNames.rb",
                "3a game": "eq.presetNames.aaaGame",
                "aaa game": "eq.presetNames.aaaGame",
                fps: "eq.presetNames.fps"
            };
            if (r[s])
                return r[s];
            const a = s.match(/^(custom|user)\s*0*([1-3])$/);
            return a ? `eq.presetNames.custom${Number(a[2])}` : null
        },
        _localizeEqModeName(e) {
            const n = (e ?? "").trim()
              , s = this._getEqPresetNameKey(n);
            return s ? {
                name: Ye.global.t(s),
                nameKey: s,
                nameRaw: n
            } : {
                name: n,
                nameKey: "",
                nameRaw: n
            }
        },
        _setEqBandParam(e, n, s) {
            const r = this._ensureEqMode(e);
            Array.isArray(r.bandList) || (r.bandList = []);
            const a = {
                bandIndex: s?.bandIndex ?? n,
                bandwidth: s?.bandwidth ?? 0,
                centerFreq: s?.centerFreq ?? 0,
                filterType: s?.filterType ?? 0,
                gain: s?.gain ?? 0,
                mode: e,
                q: s?.q ?? 0
            };
            r.bandList[n] = a
        },
        _setEqModeList(e) {
            const n = Array.isArray(this.ds3DeviceInfo.eqModeInfo) ? this.ds3DeviceInfo.eqModeInfo : [];
            this.ds3DeviceInfo.eqModeInfo = Array.isArray(e) ? e.map(s => {
                const r = s?.index ?? s?.mode ?? 0
                  , a = n[r] || {
                    gain: 0,
                    name: "",
                    nameKey: "",
                    nameRaw: "",
                    bandList: []
                };
                return {
                    index: r,
                    mode: s?.mode ?? r,
                    gain: s?.gain ?? a.gain,
                    name: s?.name ?? a.name,
                    nameKey: s?.nameKey ?? a.nameKey,
                    nameRaw: s?.nameRaw ?? a.nameRaw,
                    bandList: a.bandList ?? []
                }
            }
            ) : []
        },
        _setEqBandParams(e, n) {
            const s = this._ensureEqMode(e);
            s.bandList = Array.isArray(n) ? n.map(r => ({
                bandIndex: r?.bandIndex ?? 0,
                bandwidth: r?.bandwidth ?? 0,
                centerFreq: r?.centerFreq ?? 0,
                filterType: r?.filterType ?? 0,
                gain: r?.gain ?? 0,
                mode: e,
                q: r?.q ?? 0
            })) : []
        },
        _setUacInfo(e, n) {
            this.ds3DeviceInfo.uacInfo = {
                count: e,
                names: n
            }
        },
        _setGainMode(e) {
            this.ds3DeviceInfo.gainMode = e
        },
        _setFilterMode(e) {
            this.ds3DeviceInfo.filterMode = e
        },
        _setGameMode(e) {
            this.ds3DeviceInfo.gameMode = e
        },
        _setCurrentUacMode(e, n) {
            this.ds3DeviceInfo.currentUacMode = e,
            n !== void 0 && (this.ds3DeviceInfo.currentUacName = n)
        },
        _setLedSwitch(e) {
            this.ds3DeviceInfo.ledSwitch = e
        },
        _setFirmwareVersion(e) {
            this.ds3DeviceInfo.firmwareVersion = e
        },
        async _applyParsedReport(e) {
            const n = e?.dataView
              , s = e?.command;
            if (!(!e?.ok || !n || s == null))
                switch (s) {
                case He.GET_VOLUME:
                case He.SET_VOLUME:
                    {
                        const r = n.getUint8(2)
                          , a = 50
                          , o = this.ds3DeviceInfo.volume;
                        this.volumeInitialized === !0 && o <= a && r > a && (J3(),
                        await Qe({
                            message: Ye.global.t("alert.volumeHigh"),
                            okText: Ye.global.t("common.ok")
                        })),
                        this._setVolume(r),
                        this.volumeInitialized = !0;
                        break
                    }
                case He.GET_LED_SWITCH:
                    {
                        n.getUint8(2);
                        const r = n.getUint8(3);
                        this._setLedSwitch(r);
                        break
                    }
                case He.GET_LED_STATUS:
                    {
                        const r = n.getUint8(2)
                          , a = n.getUint8(3)
                          , o = n.getUint8(4)
                          , i = n.getUint8(5)
                          , u = n.getUint8(6)
                          , l = "#" + [a, o, i].map(c => c.toString(16).padStart(2, "0")).join("");
                        this._mergeLed(r, {
                            index: r,
                            r: a,
                            g: o,
                            b: i,
                            status: u,
                            color: l
                        });
                        break
                    }
                case He.GET_LED_INFO:
                    {
                        const r = n.getUint8(2)
                          , a = new Uint8Array(n.buffer,n.byteOffset + 3,16);
                        let o = "";
                        try {
                            o = new TextDecoder("utf-8").decode(a).replace(/\u0000+$/, "").trim()
                        } catch (i) {
                            o = Array.from(a).filter(u => u !== 0).map(u => String.fromCharCode(u)).join(""),
                            this.warn("LED 名称解析回退到手动解码", i)
                        }
                        this._mergeLed(r, {
                            name: o
                        });
                        break
                    }
                case He.GET_SAMPLE_FORMAT:
                    {
                        const r = n.getUint32(2, !0)
                          , a = n.getUint8(6);
                        this._setSampleFormat(r, a);
                        break
                    }
                case He.GET_UAC_MODE_INFO:
                    {
                        const r = n.getUint8(2)
                          , a = new Uint8Array(n.buffer,n.byteOffset + 3,8)
                          , o = new Uint8Array(n.buffer,n.byteOffset + 11,8);
                        let i = ""
                          , u = "";
                        try {
                            i = new TextDecoder("utf-8").decode(a).replace(/\u0000+$/, "").trim(),
                            u = new TextDecoder("utf-8").decode(o).replace(/\u0000+$/, "").trim()
                        } catch (l) {
                            const c = d => Array.from(d).filter(f => f !== 0).map(f => String.fromCharCode(f)).join("");
                            i = c(a),
                            u = c(o),
                            this.warn("UAC 名称解析回退到手动解码", l)
                        }
                        this._setUacInfo(r, [i, u]);
                        break
                    }
                case He.GET_CURRENT_UAC_MODE:
                    {
                        const r = n.getUint8(2)
                          , a = new Uint8Array(n.buffer,n.byteOffset + 3,8);
                        let o = "";
                        try {
                            o = new TextDecoder("utf-8").decode(a).replace(/\u0000+$/, "").trim()
                        } catch (i) {
                            o = Array.from(a).filter(u => u !== 0).map(u => String.fromCharCode(u)).join(""),
                            this.warn("当前 UAC 模式名称解析回退到手动解码", i)
                        }
                        this._setCurrentUacMode(r, o);
                        break
                    }
                case He.GET_EQ_ENABLE:
                    {
                        const r = n.getUint8(2)
                          , a = n.getUint8(3);
                        this._setEqEnable(r, a);
                        break
                    }
                case He.SET_EQ_ENABLE:
                    {
                        const r = n.getUint8(2)
                          , a = n.getUint8(3)
                          , o = n.getUint8(4);
                        this._setEqEnable(a, o, r);
                        break
                    }
                case He.GET_EQ_MODE_COUNT:
                    {
                        const r = n.getUint8(2)
                          , a = n.getUint8(3);
                        this._setEqModeCount(r, a);
                        break
                    }
                case He.GET_EQ_MODE:
                    {
                        const r = n.getUint8(2)
                          , a = n.getInt32(3, !0)
                          , o = new Uint8Array(n.buffer,n.byteOffset + 7,16);
                        let i = "";
                        try {
                            i = new TextDecoder("utf-8").decode(o).replace(/\u0000+$/, "").trim()
                        } catch (l) {
                            i = Array.from(o).filter(c => c !== 0).map(c => String.fromCharCode(c)).join(""),
                            this.warn("EQ 模式名解析回退到手动解码", l)
                        }
                        const u = this._localizeEqModeName(i);
                        this._setEqModeInfo(r, a, u.name, u.nameKey, u.nameRaw);
                        break
                    }
                case He.SET_EQ_MODE:
                    {
                        const r = n.getUint8(2)
                          , a = this.eqModeInfo || {};
                        this._setEqModeInfo(r, a.gain, a.name);
                        break
                    }
                case He.GET_EQ_PARAMS:
                case He.SET_EQ_PARAMS:
                    {
                        const r = n.getUint8(2)
                          , a = n.getUint8(3)
                          , o = n.getUint8(4)
                          , i = n.getFloat32(5, !0)
                          , u = n.getFloat32(9, !0)
                          , l = n.getFloat32(13, !0)
                          , c = n.getFloat32(17, !0)
                          , d = {
                            mode: r,
                            bandIndex: a,
                            filterType: o,
                            centerFreq: i,
                            q: u,
                            bandwidth: l,
                            gain: c
                        };
                        this._setEqBandParam(r, a, d);
                        break
                    }
                case He.RESET_EQ_PARAMS:
                    {
                        const r = n.getUint8(2)
                          , a = this;
                        a.lastResetStatus = r;
                        break
                    }
                case He.SET_MODE_GAIN_AND_NAME:
                    {
                        if ((n?.byteLength ?? 0) >= 23) {
                            const a = n.getUint8(2)
                              , o = n.getInt32(3, !0)
                              , i = new Uint8Array(n.buffer,n.byteOffset + 7,16);
                            let u = "";
                            try {
                                u = new TextDecoder("utf-8").decode(i).replace(/\u0000+$/, "").trim()
                            } catch (c) {
                                u = Array.from(i).filter(d => d !== 0).map(d => String.fromCharCode(d)).join(""),
                                this.warn("EQ 名称解析回退到手动解码", c)
                            }
                            const l = this._localizeEqModeName(u);
                            this._setEqModeInfo(a, o, l.name, l.nameKey, l.nameRaw)
                        } else {
                            const a = n.getUint8(2)
                              , o = this;
                            o.lastSetModeGainStatus = a
                        }
                        break
                    }
                case He.SET_AND_SAVE_EQ_MODE:
                    {
                        const r = n.getUint8(2)
                          , a = this;
                        a.lastSaveStatus = r;
                        break
                    }
                case He.GET_GAIN_MODE:
                case He.SET_GAIN_MODE:
                    {
                        const r = n.getUint8(2);
                        this._setGainMode(r);
                        break
                    }
                case He.GET_FILTER_MODE:
                case He.SET_FILTER_MODE:
                    {
                        const r = n.getUint8(2);
                        this._setFilterMode(r);
                        break
                    }
                case He.GET_GAME_MODE:
                case He.SET_GAME_MODE:
                    {
                        const r = n.getUint8(2);
                        this._setGameMode(r);
                        break
                    }
                case He.GET_FIRMWARE_VERSION:
                    {
                        const r = f => {
                            const p = f >> 4 & 15
                              , m = f & 15;
                            return p <= 9 && m <= 9 ? p * 10 + m : f
                        }
                          , a = n.getUint8(2)
                          , o = n.getUint8(3)
                          , i = n.getUint8(4)
                          , u = r(a)
                          , l = r(o)
                          , c = r(i)
                          , d = `${u}.${l}.${c}`;
                        this._setFirmwareVersion(d);
                        break
                    }
                case He.GET_UPSAMPLE:
                    {
                        const r = n.getUint8(2);
                        this._setUpsampleEnable(r);
                        break
                    }
                case He.SET_UPSAMPLE:
                    {
                        const r = n.getUint8(2);
                        this._setUpsampleEnable(r);
                        break
                    }
                }
        },
        async runBlock(e, n=60) {
            const s = Hh.then(async () => {
                n > 0 && await Xc(n),
                Zc++;
                try {
                    return await e()
                } finally {
                    Zc--
                }
            }
            );
            return Hh = s.catch(r => {}
            ),
            s
        },
        handleInputReport(e) {
            try {
                const s = Xn().parseInputReport(e);
                if (!s.ok) {
                    if (s.reason === "empty_frame")
                        return;
                    this.warn("inputreport 解析失败", s);
                    return
                }
                this._applyParsedReport(s)
            } catch (n) {
                this.error("处理 inputreport 发生异常", n)
            }
        },
        async runSequence(e, n=20, s=0) {
            if (!Array.isArray(e) || e.length === 0)
                return null;
            const r = async () => {
                let a;
                for (const o of e) {
                    try {
                        a = await o()
                    } catch (i) {
                        this.warn("序列函数执行失败", i)
                    }
                    n > 0 && await Xc(n)
                }
                return a
            }
            ;
            return Zc > 0 ? (s > 0 && await Xc(s),
            await r()) : this.runBlock(r, s)
        },
        info(e, n) {},
        warn(e, n) {},
        error(e, n) {},
        async sendCommand(e, n) {
            const s = Et()
              , r = Xn()
              , a = s.selectedDevice;
            if (!a)
                return this.warn("找不到设备实例，发送命令失败", name),
                !1;
            if (a && !a.opened)
                try {
                    await a.open()
                } catch (i) {
                    return this.error("打开设备失败", i),
                    !1
                }
            const o = r.buildPacket(e, n);
            return await a.sendReport(r.reportId(), o),
            !0
        },
        async receiveFeature(e, n=null) {
            const s = Et()
              , r = Xn()
              , a = e ?? r.reportId()
              , o = s.selectedDevice;
            if (!o)
                return this.warn("找不到设备实例，读取特征失败", name),
                null;
            let i;
            try {
                i = await o.receiveFeatureReport(a)
            } catch (f) {
                return this.error("接收特征报告失败", f),
                null
            }
            const u = i?.byteLength ?? 0;
            let l = i;
            if (u >= 2) {
                const f = i.getUint8(0)
                  , p = i.getUint8(1);
                f === a && p === r.sync() && (l = new DataView(i.buffer,i.byteOffset + 1,i.byteLength - 1))
            }
            const c = {
                reportId: a,
                data: l
            }
              , d = r.parseInputReport(c, n);
            return d.ok ? (this._applyParsedReport(d),
            {
                ok: d.ok,
                reportId: d.reportId,
                header: d.header,
                command: d.command,
                length: d.length,
                view: l
            }) : (d.reason === "empty_frame" || this.warn("特征解析失败或命令不匹配", {
                parsed: d,
                expectedCommand: n
            }),
            null)
        },
        async getEqModeCount() {
            if (!await this.sendCommand(He.GET_EQ_MODE_COUNT, () => {}
            ))
                return null;
            const n = await this.receiveFeature();
            (!n || !n.ok || n.command !== He.GET_EQ_MODE_COUNT) && this.warn("获取EQ模式数量响应错误")
        },
        async setEqMode(e) {
            const n = Math.min(9, Math.max(0, Number(e)));
            Et();
            let s = this.ds3DeviceInfo.eqModeCount;
            if (s || (s = await this.getEqModeCount()),
            s?.total,
            !await this.sendCommand(He.SET_EQ_MODE, o => {
                o.setUint8(2, n)
            }
            ))
                return null;
            const a = await this.receiveFeature();
            !a || !a.ok || a.command !== He.SET_EQ_MODE ? this.warn("EQ 模式切换失败", a) : (dt().sendEvent("ds3_set_eq_mode", {
                mode_index: n
            }),
            this.ds3DeviceInfo.currentEqModeIndex = n)
        },
        async getEqMode(e=!0, n) {
            const s = n == null ? !0 : e;
            if (!s) {
                let u = this.ds3DeviceInfo.eqModeCount;
                u || (u = await this.getEqModeCount());
                const l = u?.total ?? 0;
                if (typeof n != "number" || n < 0 || n >= l)
                    return this.warn("getEqMode模式索引越界", {
                        index: n,
                        total: l
                    }),
                    null
            }
            if (!await this.sendCommand(He.GET_EQ_MODE, u => {
                s ? u.setUint8(2, 255) : u.setUint8(2, n)
            }
            ))
                return null;
            const a = await this.receiveFeature();
            if (!a || !a.ok || a.command !== He.GET_EQ_MODE)
                return this.warn("获取当前EQ模式失败", a),
                null;
            const o = a.view
              , i = s ? o.getUint8(2) : n;
            return e && (this.ds3DeviceInfo.currentEqModeIndex = i),
            this.ds3DeviceInfo.eqModeInfo[i]
        },
        async getAllEqModes() {
            let e = this.ds3DeviceInfo.eqModeCount;
            e || (e = await this.getEqModeCount());
            const n = e?.total ?? 0;
            if (n <= 0)
                return this._setEqModeList([]),
                this.eqModeInfo;
            const s = [];
            for (let r = 0; r < n; r++) {
                const a = await this.getEqMode(!1, r);
                a && s.push({
                    index: r,
                    ...a
                })
            }
            return this._setEqModeList(s),
            this.eqModeInfo
        },
        async setModeGainAndName(e, n, s) {
            Et();
            let r = this.ds3DeviceInfo.eqModeCount;
            r || (r = await this.getEqModeCount());
            const a = r?.total ?? 0;
            if (typeof e != "number" || e < 0 || e >= a)
                return this.warn("setModeGainAndName模式索引越界", {
                    index: e,
                    total: a
                }),
                null;
            if (typeof n != "number" || !Number.isInteger(n) || n < -50 || n > 0)
                return this.warn("增益值越界", {
                    gain: n
                }),
                null;
            const i = (typeof s == "string" ? s : "").trim()
              , u = new TextEncoder().encode(i);
            u.length > 16 && this.warn("模式名称超长，已截断", {
                length: u.length
            });
            const l = new Uint8Array(16);
            if (l.set(u.subarray(0, Math.min(16, u.length))),
            !await this.sendCommand(He.SET_MODE_GAIN_AND_NAME, (f, p) => {
                f.setUint8(2, e),
                f.setInt32(3, n, !0),
                p.set(l, 7)
            }
            ))
                return null;
            const d = await this.receiveFeature();
            return !d || !d.ok || d.command !== He.SET_MODE_GAIN_AND_NAME ? (this.warn("设置 EQ 模式增益和名称失败", d),
            null) : (this.info("设置 EQ 模式增益和名称成功", {
                index: e,
                gain: n,
                name: s
            }),
            dt().sendEvent("ds3_set_mode_gain_and_name", {
                mode_index: e,
                gain: n
            }),
            await this.getEqMode(!1, e) ?? !0)
        },
        async getEqModeParams(e, n) {
            Et();
            let s = this.ds3DeviceInfo.eqModeCount;
            s || (s = await this.getEqModeCount());
            const r = s?.total ?? 0;
            if (typeof e != "number" || e < 0 || e > r)
                return this.warn("getEqModeParams模式索引越界", {
                    index: e,
                    total: r
                }),
                null;
            if (typeof n != "number" || n < 0 || n > this.getEqBandCount() - 1)
                return this.warn("Band 索引越界", {
                    bandIndex: n
                }),
                null;
            if (!await this.sendCommand(He.GET_EQ_PARAMS, i => {
                i.setUint8(2, e),
                i.setUint8(3, n)
            }
            ))
                return null;
            const o = await this.receiveFeature();
            if (!o || !o.ok || o.command !== He.GET_EQ_PARAMS)
                return this.warn("获取EQ参数失败", o),
                null;
            {
                const i = o.view
                  , u = i.getUint8(2)
                  , l = i.getUint8(3)
                  , c = i.getUint8(4)
                  , d = i.getFloat32(5, !0)
                  , f = i.getFloat32(9, !0)
                  , p = i.getFloat32(13, !0)
                  , m = i.getFloat32(17, !0);
                return {
                    mode: u,
                    bandIndex: l,
                    filterType: c,
                    centerFreq: d,
                    q: f,
                    bandwidth: p,
                    gain: m
                }
            }
        },
        async getAllEqBandParams(e, n={}) {
            let s = this.ds3DeviceInfo.eqModeCount;
            s || (s = await this.getEqModeCount());
            const r = s?.total ?? 0
              , a = n?.autoRepair === !0;
            if (e == null) {
                this.info("未指定 modelIndex，开始批量获取所有模式 Band 参数", r);
                const d = [];
                for (let f = 0; f < r; f++) {
                    const p = await this.getAllEqBandParams(f, n);
                    d.push(p)
                }
                return d
            }
            if (typeof e != "number" || e < 0 || e >= r)
                return this.warn("getAllEqBandParams模式索引越界", {
                    index: e,
                    total: r
                }),
                [];
            const o = this.ds3DeviceInfo.eqModeCount?.predefined ?? 0
              , i = e >= o
              , u = i ? this.getEqBandCount() : zh
              , l = []
              , c = [];
            for (let d = 0; d < u; d++)
                c.push(async () => {
                    const f = await this.getEqModeParams(e, d);
                    f && (l[d] = f)
                }
                );
            if (await this.runSequence(c, 0, 0),
            this._setEqBandParams(e, l),
            this.info("批量读取 EQ Band 参数完成", {
                mode: e,
                count: l
            }),
            a && i && this.getEqBandCount() === Yc && Array.isArray(l) && l.length >= Yc) {
                const d = l.slice(8);
                d.length > 0 && d.every(p => p && Math.abs((p.centerFreq ?? 0) - 1e3) < 1) && (this.warn(`自定义模式 ${e} 的扩展频段全部堆在 1000Hz，自动重置为默认频点分布`),
                await this.resetEqModeToDefaultFreqs(e))
            }
            return l
        },
        async setSaveEqMode(e) {
            Et();
            let n = this.ds3DeviceInfo.eqModeCount;
            n || (n = await this.getEqModeCount());
            const s = n?.total ?? 0;
            if (typeof e != "number" || e < 0 || e >= s)
                return this.warn("setSaveEqMode模式索引越界", {
                    index: e,
                    total: s
                }),
                null;
            if (!await this.sendCommand(He.SET_AND_SAVE_EQ_MODE, u => {
                u.setUint8(2, e)
            }
            ))
                return null;
            const a = await this.receiveFeature();
            if (!a || !a.ok || a.command !== He.SET_AND_SAVE_EQ_MODE)
                return this.warn("设置并保存EQ模式失败", a),
                null;
            const i = a.view.getUint8(2);
            return this.info("设置并保存EQ模式成功", i),
            dt().sendEvent("ds3_save_eq_mode", {
                mode_index: e
            }),
            i
        },
        async reSetEqParams(e) {
            Et();
            let n = this.ds3DeviceInfo.eqModeCount;
            n || (n = await this.getEqModeCount());
            const s = n?.total ?? 0;
            if (typeof e != "number" || e < 0 || e >= s)
                return this.warn("reSetEqParams模式索引越界", {
                    index: e,
                    total: s
                }),
                null;
            if (!await this.sendCommand(He.RESET_EQ_PARAMS, u => {
                u.setUint8(2, e)
            }
            ))
                return null;
            const a = await this.receiveFeature();
            if (!a || !a.ok || a.command !== He.RESET_EQ_PARAMS)
                return this.warn("复位eq参数失败", a),
                null;
            const i = a.view.getUint8(2);
            return this.info("复位eq参数成功", i),
            dt().sendEvent("ds3_reset_eq_params", {
                mode_index: e
            }),
            i
        },
        async setModeParams(e, n, s) {
            Et();
            let r = this.ds3DeviceInfo.eqModeCount;
            r || (r = await this.getEqModeCount());
            const a = r?.total ?? 0;
            if (typeof e != "number" || e < 0 || e >= a)
                return this.warn("setModeParams模式索引越界", {
                    index: e,
                    total: a
                }),
                null;
            if (typeof n != "number" || n < 0 || n > this.getEqBandCount() - 1)
                return this.warn("Band 索引越界", {
                    bandIndex: n
                }),
                null;
            const {filterType: o, centerFreq: i, q: u, bandwidth: l, gain: c} = s ?? {};
            if (!Number.isInteger(o))
                return this.warn("滤波器类型非法", {
                    filterType: o
                }),
                null;
            if ([i, u, l, c].some(E => typeof E != "number" || !isFinite(E)))
                return this.warn("滤波器参数存在非法数值", {
                    centerFreq: i,
                    q: u,
                    bandwidth: l,
                    gain: c
                }),
                null;
            const f = Jc(i, Eo.centerFreq.min, Eo.centerFreq.max)
              , p = Jc(u, Eo.q.min, Eo.q.max)
              , m = Jc(c, Eo.gain.min, Eo.gain.max)
              , g = Math.round(Number(l) * 1e3) / 1e3;
            if (!await this.sendCommand(He.SET_EQ_PARAMS, E => {
                E.setUint8(2, e),
                E.setUint8(3, n),
                E.setUint8(4, o),
                E.setFloat32(5, f, !0),
                E.setFloat32(9, p, !0),
                E.setFloat32(13, g, !0),
                E.setFloat32(17, m, !0)
            }
            ))
                return null;
            const C = await this.receiveFeature();
            return !C || !C.ok || C.command !== He.SET_EQ_PARAMS ? (this.warn("设置 EQ Band 参数失败", C),
            null) : (dt().sendEvent("ds3_set_eq_band_params", {
                mode_index: e,
                band_index: n,
                filter_type: o,
                gain: m
            }),
            await this.getEqModeParams(e, n) ?? !0)
        },
        async getLedStatus(e=0) {
            if (typeof e != "number" || e < 0 || e > 7)
                return this.warn("LED 索引越界", {
                    ledIndex: e
                }),
                null;
            if (!await this.sendCommand(He.GET_LED_STATUS, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature();
            if (!s || !s.ok || s.command !== He.GET_LED_STATUS)
                return this.warn("获取 LED 状态失败", s),
                null
        },
        async getLedInfo(e=0) {
            if (typeof e != "number" || e < 0 || e > 7)
                return this.warn("LED 索引越界", {
                    ledIndex: e
                }),
                null;
            if (!await this.sendCommand(He.GET_LED_INFO, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature();
            if (!s || !s.ok || s.command !== He.GET_LED_INFO)
                return this.warn("获取 LED 信息失败", s),
                null
        },
        async setLedSwitch(e=0, n) {
            if (typeof e != "number" || e < 0 || e > 7)
                return this.warn("LED 索引越界", {
                    ledIndex: e
                }),
                null;
            if (typeof n != "number" || !Number.isInteger(n) || n !== 0 && n !== 1)
                return this.warn("LED 开关取值非法", {
                    status: n
                }),
                null;
            if (!await this.sendCommand(He.SET_LED_SWITCH, a => {
                a.setUint8(2, e),
                a.setUint8(3, n)
            }
            ))
                return null;
            const r = await this.receiveFeature();
            if (!r || !r.ok || r.command !== He.SET_LED_SWITCH)
                return this.warn("设置LED 开关失败", r),
                null;
            dt().sendEvent("ds3_set_led_switch", {
                led_index: e,
                status: n
            })
        },
        async getLedSwitch(e=0) {
            if (typeof e != "number" || e < 0 || e > 7)
                return this.warn("LED 索引越界", {
                    ledIndex: e
                }),
                null;
            if (!await this.sendCommand(He.GET_LED_SWITCH, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.GET_LED_SWITCH);
            if (!s)
                return this.warn("获取LED 开关失败", s),
                null
        },
        async getUacModeInfo() {
            if (!await this.sendCommand(He.GET_UAC_MODE_INFO, () => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_UAC_MODE_INFO);
            n || this.warn("获取UAC 模式信息失败", n)
        },
        async setUacMode(e) {
            if (typeof e != "number" || !Number.isInteger(e) || e !== 0 && e !== 1)
                return this.warn("UAC 模式取值非法", {
                    modelIndex: e
                }),
                null;
            if (!await this.sendCommand(He.SET_UAC_MODE, s => {
                s.setUint8(2, e)
            }
            ))
                return null;
            await this.receiveFeature(),
            setTimeout( () => window.location.reload(), 400),
            dt().sendEvent("ds3_set_uac_mode", {
                mode_index: e
            })
        },
        async getCurrentUacMode() {
            if (!await this.sendCommand(He.GET_CURRENT_UAC_MODE, () => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_CURRENT_UAC_MODE);
            if (!n)
                return this.warn("获取当前UAC 模式信息失败", n),
                null
        },
        async getEqEnable() {
            if (!await this.sendCommand(He.GET_EQ_ENABLE, () => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_EQ_ENABLE);
            if (!n)
                return this.warn("获取EQ开关失败", n),
                null
        },
        async setEqEnable(e) {
            if (typeof e != "number" || !Number.isInteger(e) || e !== 0 && e !== 1)
                return this.warn("EQ开关取值非法", {
                    enable: e
                }),
                null;
            if (!await this.sendCommand(He.SET_EQ_ENABLE, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.SET_EQ_ENABLE);
            if (!s)
                return this.warn("设置EQ开关失败", s),
                null;
            dt().sendEvent("ds3_set_eq_enable", {
                enable: e
            })
        },
        async getVolume() {
            if (!await this.sendCommand(He.GET_VOLUME, () => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_VOLUME);
            if (!n)
                return this.warn("获取音量失败", n),
                null;
            const r = n.view.getUint8(2);
            return this._setVolume(r),
            r
        },
        async setVolume(e) {
            if (e = Math.max(0, Math.min(60, Number(e) || 0)) | 0,
            !await this.sendCommand(He.SET_VOLUME, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.SET_VOLUME);
            s || this.warn("设置音量失败", s),
            dt().sendEvent("ds3_set_volume", {
                volume: e
            })
        },
        async getSampleFormat() {
            if (!await this.sendCommand(He.GET_SAMPLE_FORMAT, () => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_SAMPLE_FORMAT);
            n || this.warn("获取采样率和格式失败", n)
        },
        async setGainMode(e) {
            if (e = e ? 1 : 0,
            !await this.sendCommand(He.SET_GAIN_MODE, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.SET_GAIN_MODE);
            if (!s)
                return this.warn("设置增益模式失败", s),
                null;
            dt().sendEvent("ds3_set_gain_mode", {
                mode_index: e
            })
        },
        async getGainMode() {
            if (!await this.sendCommand(He.GET_GAIN_MODE, s => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_GAIN_MODE);
            if (!n)
                return this.warn("设置增益模式失败", n),
                null
        },
        async getFilterMode() {
            if (!await this.sendCommand(He.GET_FILTER_MODE, s => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_FILTER_MODE);
            if (!n)
                return this.warn("获取滤波器模式失败", n),
                null
        },
        async setFilterMode(e) {
            if (e = Math.max(0, Math.min(8, Math.floor(Number(e)))) || 0,
            !await this.sendCommand(He.SET_FILTER_MODE, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.SET_FILTER_MODE);
            if (!s)
                return this.warn("设置滤波器模式失败", s),
                null;
            dt().sendEvent("ds3_set_filter_mode", {
                mode_index: e
            }),
            await this.getFilterMode()
        },
        async getGameMode() {
            if (!await this.sendCommand(He.GET_GAME_MODE, r => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_GAME_MODE);
            return n ? n.view.getUint8(2) : (this.warn("获取游戏模式失败", n),
            null)
        },
        async setGameMode(e) {
            if (e = Math.max(0, Math.min(2, Math.floor(Number(e)))) || 0,
            !await this.sendCommand(He.SET_GAME_MODE, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.SET_GAME_MODE);
            if (!s)
                return this.warn("Failed to set game mode.", s),
                null;
            dt().sendEvent("ds3_set_game_mode", {
                mode_index: e
            })
        },
        async resetEqModeToDefaultFreqs(e, n) {
            const s = {
                8: [32, 64, 125, 250, 500, 1e3, 2e3, 4e3],
                32: [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1e3, 1250, 1600, 2e3, 2500, 3150, 4e3, 5e3, 6300, 8e3, 1e4, 12500, 16e3, 2e4, 2e4]
            }
              , r = Number(n)
              , a = r === 8 || r === 32 ? r : this.getEqBandCount()
              , i = (s[a] ?? s[8]).map( (u, l) => async () => {
                await this.setModeParams(e, l, {
                    bandwidth: 1,
                    filterType: 2,
                    centerFreq: u,
                    gain: 0,
                    q: .71
                })
            }
            );
            await this.runSequence([...i, async () => {
                await this.getAllEqBandParams(e)
            }
            ], 10, 0)
        },
        getEqBandCount() {
            return this.checkFirmwareVersion(X3) ? Yc : zh
        },
        checkFirmwareVersion(e) {
            const n = this.ds3DeviceInfo.firmwareVersion;
            if (!n || typeof n != "string")
                return this.warn("当前固件版本未知，无法进行版本比较"),
                !1;
            const s = c => {
                const d = c.split(".").map(f => parseInt(f, 10));
                return [d[0] || 0, d[1] || 0, d[2] || 0]
            }
              , [r,a,o] = s(n)
              , [i,u,l] = s(e);
            return r > i ? !0 : r < i ? !1 : a > u ? !0 : a < u ? !1 : o >= l
        },
        async getFirmwareVersion() {
            if (!await this.sendCommand(He.GET_FIRMWARE_VERSION, u => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_FIRMWARE_VERSION);
            if (!n)
                return this.warn("获取固件版本失败", n),
                null;
            const s = n.view
              , r = u => {
                const l = u >> 4 & 15
                  , c = u & 15;
                return l <= 9 && c <= 9 ? l * 10 + c : u
            }
              , a = r(s.getUint8(2))
              , o = r(s.getUint8(3))
              , i = r(s.getUint8(4));
            return `${a}.${o}.${i}`
        },
        async getUpsample() {
            if (!await this.sendCommand(He.GET_UPSAMPLE, () => {}
            ))
                return null;
            const n = await this.receiveFeature(void 0, He.GET_UPSAMPLE);
            if (!n)
                return this.warn("获取升频开关失败", n),
                null
        },
        async setUpsample(e) {
            if (typeof e != "number" || !Number.isInteger(e) || e !== 0 && e !== 1)
                return this.warn("升频开关取值非法", {
                    enable: e
                }),
                null;
            if (!await this.sendCommand(He.SET_UPSAMPLE, r => {
                r.setUint8(2, e)
            }
            ))
                return null;
            const s = await this.receiveFeature(void 0, He.SET_UPSAMPLE);
            if (!s)
                return this.warn("设置升频开关失败", s),
                null;
            dt().sendEvent("ds3_set_upsample", {
                enable: e
            })
        }
    }
})
  , Ie = {
    SET_EQ_MODE: 138,
    GET_EQ_MODE: 139,
    SET_MODE_GAIN_AND_NAME: 140,
    SET_EQ_PARAMS: 141,
    GET_EQ_PARAMS: 142,
    RESET_EQ_PARAMS: 144,
    GET_EQ_MODE_COUNT: 145,
    SET_AND_SAVE_EQ_MODE: 146,
    SET_VOLUME: 147,
    GET_VOLUME: 148,
    GET_LED_INFO: 149,
    SET_LED_SWITCH: 150,
    GET_LED_SWITCH: 151,
    GET_LED_STATUS: 152,
    GET_UAC_MODE_INFO: 154,
    SET_UAC_MODE: 155,
    GET_CURRENT_UAC_MODE: 156,
    SET_EQ_ENABLE: 157,
    GET_EQ_ENABLE: 158,
    GET_SAMPLE_FORMAT: 159,
    SET_GAIN_MODE: 160,
    GET_GAIN_MODE: 161,
    SET_FILTER_MODE: 162,
    GET_FILTER_MODE: 163,
    SET_GAME_MODE: 164,
    GET_GAME_MODE: 165,
    GET_FIRMWARE_VERSION: 166,
    SET_FPS_XMOS_GAME_SELECT: 167,
    GET_FPS_XMOS_GAME_SELECT: 168,
    SET_INPUT_SOURCE: 176,
    SET_MUTE_SWITCH: 177,
    GET_MUTE_SWITCH: 178,
    SET_LISTEN_SWITCH: 179,
    GET_LISTEN_SWITCH: 180,
    SET_FPS_MODULE_ENABLE: 181,
    GET_FPS_MODULE_ENABLE: 182,
    SET_FPS_EQ_MODE: 183,
    GET_FPS_EQ_MODE: 184,
    SET_FPS_EQ_BAND_GAIN: 185,
    GET_FPS_EQ_BAND_GAIN: 186,
    SET_FPS_EQ_MODE_NAME: 187,
    GET_FPS_EQ_MODE_NAME: 188,
    SET_FPS_DRC_MODE: 189,
    GET_FPS_DRC_MODE: 190
}
  , eC = 16
  , tC = 8
  , nC = "1.0.0"
  , sC = new Set(["0.0.0", "5.5.6"]);