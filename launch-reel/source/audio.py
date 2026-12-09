import numpy as np, wave
sr=44100; T=21.2; N=int(sr*T); BEAT=0.5
rng=np.random.default_rng(3)
L=np.zeros(N);R=np.zeros(N)
def add(sig,t0,pan=0.0,gain=1.0):
    i=int(t0*sr)
    if i>=N: return
    s=sig[:N-i]*gain
    L[i:i+len(s)]+=s*(1-max(0,pan));R[i:i+len(s)]+=s*(1+min(0,pan))
t=lambda d:np.arange(int(sr*d))/sr
def env(d,a=0.005,r=None):
    x=t(d);r=r or d*0.9
    return np.minimum(1,x/a)*np.exp(-x/ (r/4))
def kick(g=1):
    x=t(0.35);f=50+110*np.exp(-x*28);ph=2*np.pi*np.cumsum(f)/sr
    return np.sin(ph)*np.exp(-x*9)*g
def hat(g=.4,d=0.06):
    x=t(d);n=rng.standard_normal(len(x));n=np.diff(n,prepend=0);return n*np.exp(-x*70)*g
def clap(g=.6):
    x=t(0.25);n=rng.standard_normal(len(x));n=n-np.convolve(n,np.ones(6)/6,'same');return n*(np.exp(-x*22)+0.6*np.exp(-((x-0.012)*200)**2))*g*.6
def tone(f,d,kind='saw',a=0.01,dec=3.0,g=.3,det=0.004):
    x=t(d);o=0
    for dd in (-det,0,det):
        ph=2*np.pi*f*(1+dd)*x
        o=o+(2*((f*(1+dd)*x)%1)-1 if kind=='saw' else np.sin(ph))
    o/=3
    e=np.minimum(1,x/a)*np.exp(-x*dec)
    return o*e*g
def lp(sig,k):
    c=np.cumsum(np.insert(sig,0,0));return (c[k:]-c[:-k])/k
def noise_riser(d,g=.5):
    x=t(d);n=rng.standard_normal(len(x));k=np.linspace(0,1,len(x))
    n=np.diff(n,prepend=0)*(k**2.2);return n*g
def whoosh(d=0.4,g=.5):
    x=t(d);n=rng.standard_normal(len(x));n=lp(n,6);n=np.pad(n,(0,len(x)-len(n)))
    return n*np.sin(np.pi*x/d)**2*g
mf=lambda m:440*2**((m-69)/12)
chords=[[57,60,64],[53,57,60],[48,55,60],[55,59,62]] # Am F C G (-ish)
roots=[45,41,36,43]
# pad: bar = 2s, from 0
for bar in range(11):
    t0=bar*2.0
    ch=chords[bar%4]
    g=0.10 if t0<3 else 0.14
    for m in ch:
        add(tone(mf(m),2.2,'saw',a=0.4,dec=0.25,g=g,det=0.006)*0.6+tone(mf(m+12),2.2,'sine',a=0.5,dec=0.3,g=g*.7),t0,pan=((m%3)-1)*0.3)
# intro atmos riser
add(noise_riser(3.0,.35),0.0)
# letter hits (soft thumps)
for i in range(6): add(kick(.35),0.5+i*0.26)
# S2: kick on beat from 3.0, hats off-beat
for b in range(int(3.0/BEAT),int(17.2/BEAT)):
    tt=b*BEAT
    if tt>=3.0: add(kick(.9),tt)
for b in range(int(3.0/BEAT),int(18.6/BEAT)):
    tt=b*BEAT+BEAT/2
    if tt>=3.0: add(hat(.35),tt,pan=.2)
# bass 8ths from 6.5
for b in range(int(6.5/BEAT)*2,int(18.5/BEAT)*2):
    tt=b*0.25
    if tt<6.5 or tt>18.6: continue
    bar=int(tt//2.0);root=roots[bar%4]
    if (b%2==0): add(tone(mf(root),0.22,'sine',a=0.004,dec=6,g=.55)+tone(mf(root+12),0.22,'saw',a=0.004,dec=9,g=.12),tt)
# claps on 2&4 from 9.5
for b in range(int(9.5/BEAT),int(17.2/BEAT)):
    if b%2==1: add(clap(.55),b*BEAT)
# arp plucks in S4/S5 (9.5-17.2)
pent=[69,72,76,79,81,76,72,67]
for k in range(int(9.5/0.25),int(17.2/0.25)):
    tt=k*0.25;bar=int(tt//2.0);ch=chords[bar%4]
    n=ch[k%3]+12+(12 if (k//3)%2 else 0)
    add(tone(mf(n),0.3,'sine',a=0.003,dec=9,g=.22),tt,pan=(-1)**k*0.35)
# melody-ish plucks in S2/S3 (3.0-9.5) sparse
for k in range(int(3.0/0.5),int(9.5/0.5)):
    tt=k*0.5;bar=int(tt//2.0);ch=chords[bar%4]
    if k%2==0: add(tone(mf(ch[(k//2)%3]+24),0.5,'sine',a=0.003,dec=5,g=.16),tt+0.25,pan=.3)
# risers & whooshes at wipe/cuts
for tc in [2.95,9.45,13.45,14.75,16.0,17.2]:
    add(whoosh(0.4,.6),tc-0.2)
add(noise_riser(0.5,.6),5.5)  # before problem collapse/logo
add(noise_riser(0.9,.45),16.3)
# S3 logo hit at 7.5 and S6 stinger at 18.8
add(kick(1.2),7.5)
for tt in (9.5,13.5,14.75,16.0): add(kick(1.1),tt)
# final stinger
add(kick(1.4),18.8)
for m,dly in [(57,0),(60,0.0),(64,0.0),(69,0.0),(76,0.05),(81,0.1)]:
    add(tone(mf(m),2.2,'sine',a=0.004,dec=1.6,g=.28),18.8+dly)
    add(tone(mf(m),2.2,'saw',a=0.01,dec=2.0,g=.08),18.8+dly)
add(tone(mf(33),2.2,'sine',a=0.01,dec=0.9,g=.8),18.8)
# tagline ticks
for i in range(3): add(tone(mf(81+i*3),0.3,'sine',a=0.002,dec=10,g=.3),19.45+i*0.28)
# simple stereo delay reverb tail
def echo(x,d,fb):
    y=x.copy();k=int(d*sr)
    for i in range(1,5):
        y[k*i:]+=x[:-k*i]*(fb**i)
    return y
L=echo(L,0.375,.35);R=echo(R,0.5,.3)
# sidechain-ish duck pads on kick: skip. master
fade=np.ones(N);fade[-int(sr*0.7):]=np.linspace(1,0,int(sr*0.7))
fi=np.linspace(0,1,int(sr*0.4));fade[:len(fi)]*=fi
L*=fade;R*=fade
m=max(np.abs(L).max(),np.abs(R).max());g=0.89/m
out=np.stack([L,R],1)*g
out=np.tanh(out*1.2)/np.tanh(1.2)*0.95
pcm=(out*32767).astype('<i2')
w=wave.open('audio.wav','wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(sr);w.writeframes(pcm.tobytes());w.close()
print('ok',N/sr)
