// The e-paper class of lib/epaperfw.js with an imitated SSD1680 at the other end of its
// wires (test/displays.test.js). Exit code: how many checks failed.
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <string>
#include <vector>
#define HIGH 1
#define LOW 0
#define OUTPUT 1
#define INPUT 0
#define MSBFIRST 1
#define SPI_MODE0 0
static uint32_t T=0; uint32_t millis(){return T;} 
struct Chip{ // SSD1680, as far as the data sheet's commands used here go
 uint8_t bw[296][16],rw[296][16];int x=0,y=0,xs=0,xe=15,ys=0,ye=295;int cmd=-1,n=0;bool busyOn=false,sleep=false;uint32_t until=0;int full=0,part=0,mode=0;uint32_t dur=0;uint8_t seen[2][296][16];int bad=0;
 int cs=1,dc=0,sck=0,mosi=0,bits=0;uint8_t sh=0;
 void reset(){sleep=false;x=y=0;}
 void update(){memcpy(seen[0],bw,sizeof bw);memcpy(seen[1],rw,sizeof rw);if(mode==0xF7)full++;else if(mode==0xFF)part++;else bad++;until=T+dur;}
 bool busy(){return T<until;}
 void byte(bool isData,uint8_t b){ if(sleep||busy()){bad++;return;}
  if(!isData){cmd=b;n=0;if(b==0x12){x=y=0;xs=0;xe=15;ys=0;ye=295;}else if(b==0x20)update();return;}
  switch(cmd){case 0x44:n?xe=b:xs=b;break;case 0x45:if(n==0)ys=b;if(n==1)ys|=b<<8;if(n==2)ye=b;if(n==3)ye|=b<<8;break;case 0x4E:x=b;break;case 0x4F:n?y|=b<<8:y=b;break;
  case 0x24:case 0x26:(cmd==0x24?bw:rw)[y][x]=b;if(++x>xe){x=xs;if(++y>ye)y=ys;}break;case 0x22:mode=b;break;case 0x10:sleep=true;break;case 0x11:if(b!=3)bad++;}n++;}
} chip; int PCS=10,PDC=9,PRST=8,PBUSY=7,PSCK=12,PMOSI=11; bool dead=false;
void pinMode(int,int){} void delay(int ms){T+=ms;}
int digitalRead(int p){return p==PBUSY?(dead||chip.busy()):0;}
void digitalWrite(int p,int v){ if(p==PRST){if(!v)chip.reset();}else if(p==PCS){chip.cs=v;chip.bits=0;}else if(p==PDC)chip.dc=v;else if(p==PMOSI)chip.mosi=v;else if(p==PSCK){if(v&&!chip.sck&&!chip.cs){chip.sh=chip.sh<<1|chip.mosi;if(++chip.bits==8){chip.byte(chip.dc,chip.sh);chip.bits=0;}}chip.sck=v;}}
struct SPISettings{SPISettings(int,int,int){}};struct SPIClass{void beginTransaction(SPISettings){}void endTransaction(){}void transfer(uint8_t b){if(!chip.cs)chip.byte(chip.dc,b);}};
struct S{int lines=0;void println(const char*s){puts(s);lines++;}}Serial;
struct Adafruit_GFX{int16_t WIDTH,HEIGHT,_width,_height,cx=0,cy=0;uint8_t rotation=0,ts=1;uint16_t fg=1,bg=0;Adafruit_GFX(int w,int h):WIDTH(w),HEIGHT(h),_width(w),_height(h){}virtual void drawPixel(int16_t,int16_t,uint16_t)=0;virtual void fillScreen(uint16_t)=0;
 void setRotation(int r){rotation=r;_width=r&1?HEIGHT:WIDTH;_height=r&1?WIDTH:HEIGHT;}void setTextSize(int s){ts=s;}void setTextColor(int f,int b){fg=f;bg=b;}void setCursor(int x,int y){cx=x;cy=y;}
 void print(const char*s){for(;*s;s++){for(int i=0;i<6;i++){uint8_t l = i < 5 ? (uint8_t)(*s * (i + 3)) & 127 : 0;for(int j=0;j<8;j++,l>>=1)for(int a=0;a<ts;a++)for(int b=0;b<ts;b++)drawPixel(cx+i*ts+a,cy+j*ts+b,l&1?fg:bg);}cx+=6*ts;}}};
#include "cls.h"
SPIClass spi;
#define CHECK(x) do{if(!(x)){printf("FAIL line %d: %s\n",__LINE__,#x);fails++;}}while(0)
int fails=0;
void run(MfEpaper&d,uint32_t ms){for(uint32_t e=T+ms;T<e;T+=5)d.tick();}
int main(){
 {MfEpaper d(128,296,true,false,30000,10,9,8,7,12,11,&spi);chip.dur=20000;d.begin();d.setRotation(1);d.fillScreen(0);
 auto line=[&](int y,int s,int c,const char*t){d.setTextSize(s);d.setTextColor(c,0);d.setCursor(0,y);d.print(t);};
 line(0,3,0xF800,"Hello e-paper   ");line(36,2,0xFFFF,"BOOT pressed: 0         ");line(72,2,0xFFFF,"On for 0 min            ");
 run(d,3000);CHECK(chip.full==1);
 auto dot=[&](int plane,int x,int y){int px=127-y,py=x;return (chip.seen[plane][py][px/8]>>(7-(px&7)))&1;};
 int reds=0,blacks=0;for(int y=0;y<128;y++)for(int x=0;x<296;x++){reds+=dot(1,x,y);blacks+=!dot(0,x,y);if(y>=24)CHECK(!dot(1,x,y));if(y<24||(y>51&&y<72)||y>87)CHECK(dot(0,x,y));}CHECK(reds>300);CHECK(blacks>300);
 uint32_t longest=0;line(36,2,0xFFFF,"BOOT pressed: 7         "); // during the refresh
 for(int i=0;i<4000;i++){uint32_t a=T;d.tick();if(T-a>longest)longest=T-a;T+=5;} CHECK(chip.full==1);CHECK(longest<=60);
 run(d,35000);CHECK(chip.full==2);
 run(d,25000);line(36,2,0xFFFF,"BOOT pressed: 7         ");d.fillScreen(0);line(0,3,0xF800,"Hello e-paper   ");line(36,2,0xFFFF,"BOOT pressed: 7         ");line(72,2,0xFFFF,"On for 0 min            ");run(d,60000);CHECK(chip.full==2); // the same picture
 dead=true;line(72,2,0xFFFF,"On for 5 min            ");run(d,70000);dead=false;CHECK(Serial.lines==1);CHECK(chip.bad==0);}
 {chip=Chip();chip.dur=700;MfEpaper d(122,250,false,true,0,10,9,8,7,12,11,nullptr);d.begin();d.setRotation(1);
 for(int k=0;k<23;k++){char t[20];sprintf(t,"Value %d  ",k);d.setTextSize(3);d.setTextColor(0xFFFF,0);d.setCursor(0,98);d.print(t);run(d,3000);}
 printf("full %d part %d bad %d\n",chip.full,chip.part,chip.bad);CHECK(chip.full==3);CHECK(chip.part==20);CHECK(chip.bad==0);
 // values that never rest: still shown, about every 5 s
 int was=chip.full+chip.part;for(int k=0;k<200;k++){d.setCursor(0,0);char t[9];sprintf(t,"%d ",k);d.print(t);run(d,100);}printf("restless: %d\n",chip.full+chip.part-was);CHECK(chip.full+chip.part-was>=3);}
 return fails;}
